import { describe, it, expect } from "vitest";
import type { ScrapeDigest } from "../../src/lib/digest/report.js";
import { EVENTBRITE_SWEEP_BUDGET_SELECTOR } from "../../src/lib/health/structure-warnings.js";
import { renderHealthDigest as send } from "./render-digest.js";

/**
 * The health section leads with a summary: one plain-language line per
 * problem, grouped by whether anyone has to act, and only then the evidence.
 *
 * 2026-12-15 digest: the owner read the section top to bottom and could not
 * tell what was wrong. It opened on a sportshub selector name and a raw sample,
 * then three luma ceilings with their __NEXT_DATA__ paths, then seven esplanade
 * urls — one item needing a fix, three needing nothing, all at the same weight,
 * and the one reason that mattered ("its date line reads `10 April 2027, 8pm`,
 * a shape the parser does not know") had to be assembled from three lines.
 */
describe("digest health summary", () => {
  type Health = NonNullable<ScrapeDigest["health"]>;

  /** The health section of the text part, from its heading to the next section. */
  const healthOf = (text: string) => {
    const start = text.indexOf("⚠️  Scraper Health");
    const end = text.indexOf("──── Date", start);
    return text.slice(start, end === -1 ? undefined : end);
  };

  /** The block under a tier heading, up to the next blank line. */
  const tier = (section: string, heading: string) => {
    const at = section.indexOf(heading);
    if (at === -1) return null;
    const end = section.indexOf("\n\n", at);
    return section.slice(at, end === -1 ? undefined : end);
  };

  const days = (n: number, atLeast = false) => ({ days: n, atLeast, isNew: false });

  // The 2026-12-15 digest, as sent.
  const TODAY: Partial<Health> = {
    expectedEmptySources: ["activesg"],
    structureWarnings: [
      {
        source: "sportshub",
        selector: "calendar row date text",
        detail: "no date parsed from the calendar row — date FORMAT changed",
        sample: "10 April 2027, 8pm",
        history: days(6),
      },
      ...["the first 20 popular events", "tech", "ai"].map((what) => ({
        source: "luma",
        selector: `${what} __NEXT_DATA__`,
        detail: `listing truncated: ${what} page holds only its first 25 events`,
        url: "https://luma.com/singapore",
        truncation: "upstream" as const,
        history: days(7, true),
      })),
    ],
    fetchFailures: [
      {
        source: "esplanade",
        status: 404,
        count: 7,
        urls: Array.from({ length: 7 }, (_, i) => `https://www.esplanade.com/whats-on/2027/p${i}`),
        urlCount: 7,
        history: {
          ...days(7, true),
          newUrls: ["https://www.esplanade.com/whats-on/2027/p0"],
          newUrlCount: 1,
          goneUrlCount: 7,
        },
      },
    ],
  };

  it("puts the summary above every detail block", async () => {
    const section = healthOf((await send(TODAY)).text);
    const summaryEnd = section.indexOf("No action needed");
    expect(section.indexOf("Needs action")).toBeGreaterThan(-1);
    expect(section.indexOf("Needs action")).toBeLessThan(summaryEnd);
    for (const heading of [
      "Parser structure changed",
      "Listing truncated",
      "Dead upstream links",
    ]) {
      expect(section.indexOf(heading)).toBeGreaterThan(summaryEnd);
    }
    expect(section).toMatch(/\nDetails/);
  });

  it("names the exact reason for a parser break in one line: what it saw, how long, what to do", async () => {
    const section = healthOf((await send(TODAY)).text);
    const act = tier(section, "⛔ Needs action (1)");
    expect(act).not.toBeNull();
    expect(act).toContain(
      "  - sportshub: the page loaded, but the parser could not read it " +
        "(no date parsed from the calendar row — date FORMAT changed). " +
        'Saw "10 April 2027, 8pm". 6 days running.',
    );
    expect(act).toMatch(/→ Re-read a live page and update the parser/);
  });

  it("files what needs nothing under its own tier, one line per source", async () => {
    const section = healthOf((await send(TODAY)).text);
    const fine = tier(section, "✅ No action needed (3)");
    expect(fine).not.toBeNull();
    // Three luma ceilings are one fact about luma, not three.
    expect(fine!.match(/ {2}- luma:/g)).toHaveLength(1);
    expect(fine).toContain(
      "  - luma: 3 listings are capped by the source itself; we deliberately read no further. 7+ days running.",
    );
    expect(fine).toContain(
      "  - esplanade: the listing names 7 pages that are not live (HTTP 404: withdrawn, or not published yet); " +
        "re-requested every run. 7+ days running; 1 new since the last run.",
    );
    expect(fine).toContain("  - Expected empty (known, not a break): activesg");
    // Nothing in this tier tells anyone to do anything.
    expect(fine).not.toContain("→");
  });

  it("keeps the evidence — selector, sample, urls — in the details, not the summary", async () => {
    const section = healthOf((await send(TODAY)).text);
    const details = section.slice(section.indexOf("\nDetails"));
    const summary = section.slice(0, section.indexOf("\nDetails"));
    expect(details).toContain("expected: calendar row date text");
    expect(details).toContain("saw: 10 April 2027, 8pm");
    expect(details).toContain("https://www.esplanade.com/whats-on/2027/p0 [new]");
    expect(summary).not.toContain("https://");
    expect(summary).not.toContain("expected:");
  });

  it("quotes a text sample but leaves a markup sample to the details", async () => {
    const section = healthOf(
      (
        await send({
          structureWarnings: [
            {
              source: "sportshub",
              selector: "i.icon-calendar inside .tkg-detail-card__group-info",
              detail: "panel present but no calendar row — date markup changed",
              sample: '<p class="detail-label">Dates</p>',
              count: 31,
            },
          ],
        })
      ).text,
    );
    const act = tier(section, "⛔ Needs action (1)")!;
    expect(act).toContain(
      "  - sportshub: the page loaded, but the parser could not read it " +
        "(panel present but no calendar row — date markup changed) ×31.",
    );
    expect(act).not.toContain("detail-label");
    expect(section).toContain('saw: <p class="detail-label">Dates</p>');
  });

  it("clips a long text sample in the summary and keeps it whole in the details", async () => {
    const long = Array.from({ length: 12 }, (_, i) => `${i + 1} Oct 2026, 12pm to 7pm`).join(" | ");
    const section = healthOf(
      (
        await send({
          structureWarnings: [
            { source: "sportshub", selector: "row", detail: "new format", sample: long },
          ],
        })
      ).text,
    );
    const act = tier(section, "⛔ Needs action (1)")!;
    const quoted = act.match(/Saw "([^"]*)"/)![1];
    expect(quoted.length).toBeLessThanOrEqual(80);
    expect(quoted.endsWith("…")).toBe(true);
    expect(section).toContain(`saw: ${long}`);
  });

  it("tiers every other kind of signal by whether anyone must act", async () => {
    const section = healthOf(
      (
        await send({
          failedSources: ["nlb"],
          zeroFoundSources: ["mandai", "natgallery"],
          zeroStreaks: { mandai: 39, natgallery: 1 },
          occurrenceFallbackHits: 2,
          fetchFailures: [
            { source: "heritage-fest", status: 403, count: 17, history: days(41) },
            { source: "meetup", error: "timeout", count: 2 },
          ],
          structureWarnings: [
            {
              source: "esplanade",
              selector: "MAX_DETAIL_FETCHES",
              detail: "listing truncated: 1164 candidates, fetch budget 1200 read 1200",
              truncation: "budget",
            },
          ],
          warningHistory: { firstRun: false, saveError: "permission denied", cleared: [] },
        })
      ).text,
    );
    const act = tier(section, "⛔ Needs action (5)")!;
    expect(act).not.toBeNull();
    expect(act).toContain(
      "  - nlb: the scraper threw an error, so this run added no events from it.",
    );
    expect(act).toContain(
      "  - mandai: 0 events for 39 days running. The scraper finds nothing on its listing — the markup has probably changed.",
    );
    expect(act).toContain(
      "  - heritage-fest: the site refused our requests (HTTP 403 ×17), so those pages were not read. 41 days running.",
    );
    expect(act).toContain(
      "  - meetup: could not reach the site (timeout ×2), so those pages were not read.",
    );
    expect(act).toContain(
      "  - esplanade: our own fetch cap stopped the read early (listing truncated: 1164 candidates, fetch budget 1200 read 1200).",
    );
    expect(act).toMatch(/→ Raise the cap or narrow the candidates/);
    // The longest outage leads: the 39-day break outranks today's crash.
    expect(act.indexOf("mandai")).toBeLessThan(act.indexOf("nlb"));

    const watch = tier(section, "⚠️ Watch (3)")!;
    expect(watch).not.toBeNull();
    expect(watch).toContain(
      "  - natgallery: 0 events this run (1 day so far) — may be a quiet day; needs action at 3 days.",
    );
    expect(watch).toContain(
      "  - database: Occurrence RPC fallback hits: 2 — prod DB may be missing the replace_event_occurrences migration (non-atomic writes).",
    );
    expect(watch).toContain(
      "  - warning history: this run's warnings were not saved (permission denied) — the next digest compares with the run before this one.",
    );
    expect(section).not.toContain("No action needed");
  });

  it("tells a server error apart from a refusal", async () => {
    const section = healthOf(
      (await send({ fetchFailures: [{ source: "nlb", status: 503, count: 4 }] })).text,
    );
    const act = tier(section, "⛔ Needs action (1)")!;
    expect(act).toContain(
      "  - nlb: the site failed with a server error (HTTP 503 ×4), so those pages were not read.",
    );
    expect(act).not.toContain("refused");
  });

  // #295: the summary tells a refusal, a server error and no answer at all
  // apart, and the details listed all three under "upstream rejected the
  // request". A timeout filed as a refusal sends the reader to look for a block
  // when the fix is to check whether the site is up.
  describe("a fetch failure's details heading", () => {
    const REFUSED = { source: "heritage-museum", status: 403, count: 2 };
    const SERVER_ERROR = { source: "mandai", status: 503, count: 1 };
    const NO_ANSWER = {
      source: "esplanade",
      error: "TimeoutError: The operation was aborted due to timeout",
      count: 3,
    };

    /** The details heading a row is listed under: the nearest unindented line above it. */
    const headingOver = (section: string, row: string) => {
      const lines = section.split("\n");
      const at = lines.findIndex((l) => l.startsWith(row));
      expect(at).toBeGreaterThan(-1);
      return lines
        .slice(0, at)
        .reverse()
        .find((l) => l !== "" && !l.startsWith(" "));
    };

    it("names the cause its summary line names", async () => {
      const section = healthOf(
        (await send({ fetchFailures: [REFUSED, NO_ANSWER, SERVER_ERROR] })).text,
      );
      expect(section).toContain("  - heritage-museum: the site refused our requests (HTTP 403 ×2)");
      expect(section).toContain("  - mandai: the site failed with a server error (HTTP 503)");
      expect(section).toContain("  - esplanade: could not reach the site (TimeoutError");

      expect(headingOver(section, "  - heritage-museum: HTTP 403")).toBe(
        "Fetch failures (upstream rejected the request, NOT an empty listing):",
      );
      const server = headingOver(section, "  - mandai: HTTP 503");
      expect(server).toMatch(/^Fetch failures\b.*server error/);
      expect(server).not.toMatch(/rejected|refused/);
      const noAnswer = headingOver(section, "  - esplanade: TimeoutError");
      expect(noAnswer).toMatch(/^Fetch failures\b.*could not reach the site/);
      expect(noAnswer).not.toMatch(/rejected|refused/);
    });

    it("leaves each cause escalating the subject on its own", async () => {
      for (const f of [REFUSED, SERVER_ERROR, NO_ANSWER]) {
        const { subject } = await send({ fetchFailures: [f] });
        expect(subject).toContain("ACTION REQUIRED");
      }
    });
  });

  // #349: the summary line and the details heading name the cause (#295), but
  // AT A GLANCE said "blocked" and a dry source said "Its requests are being
  // refused" for all three, so a timeout read as a block one line above the
  // fetch line that says the site could not be reached.
  describe("a fetch failure's cause, outside its fetch line", () => {
    const REFUSED = { source: "heritage-museum", status: 403, count: 2 };
    const SERVER_ERROR = { source: "mandai", status: 503, count: 1 };
    const NO_ANSWER = { source: "esplanade", error: "fetch failed", count: 3 };

    const glance = (text: string) => text.split("\n").find((l) => l.includes("▸ Health:"));
    const dry = (source: string) => ({ zeroFoundSources: [source], zeroStreaks: { [source]: 4 } });

    it("AT A GLANCE names the cause of each source", async () => {
      expect(glance((await send({ fetchFailures: [REFUSED] })).text)).toBe(
        "  ▸ Health:   ⛔ blocked: heritage-museum",
      );
      expect(glance((await send({ fetchFailures: [SERVER_ERROR] })).text)).toBe(
        "  ▸ Health:   ⛔ server errors: mandai",
      );
      expect(glance((await send({ fetchFailures: [NO_ANSWER] })).text)).toBe(
        "  ▸ Health:   ⛔ unreachable: esplanade",
      );
    });

    it("AT A GLANCE groups a run that mixes causes, in the details' order", async () => {
      const { text } = await send({ fetchFailures: [NO_ANSWER, REFUSED, SERVER_ERROR] });
      expect(glance(text)).toBe(
        "  ▸ Health:   ⛔ blocked: heritage-museum; server errors: mandai; unreachable: esplanade",
      );
    });

    it("a dry source says why in the words of its fetch line", async () => {
      const cases = [
        [REFUSED, "Its requests are being refused (see its fetch line)."],
        [SERVER_ERROR, "Its site is failing with a server error (see its fetch line)."],
        [NO_ANSWER, "Its site could not be reached (see its fetch line)."],
      ] as const;
      for (const [f, why] of cases) {
        const { subject, text } = await send({ ...dry(f.source), fetchFailures: [f] });
        const act = tier(healthOf(text), "⛔ Needs action")!;
        expect(act).toContain(`  - ${f.source}: 0 events for 4 days running. ${why}\n`);
        expect(act).not.toContain("Re-read the live listing");
        expect(subject).toContain("ACTION REQUIRED");
      }
    });

    it("a dry source refused on one page and timed out on another still reads as refused", async () => {
      const { text } = await send({
        ...dry("heritage-museum"),
        fetchFailures: [{ ...NO_ANSWER, source: "heritage-museum" }, REFUSED],
      });
      expect(healthOf(text)).toContain(
        "  - heritage-museum: 0 events for 4 days running. Its requests are being refused (see its fetch line).",
      );
    });
  });

  it("lists a cleared signal once, in the summary", async () => {
    const { text } = await send({
      fetchFailures: [{ source: "esplanade", status: 404, count: 1, url: "https://e/a" }],
      warningHistory: { firstRun: false, cleared: ["sportshub: no date parsed"] },
    });
    const section = healthOf(text);
    expect(section.match(/Cleared since the last run/g)).toHaveLength(1);
    expect(section.indexOf("Cleared since the last run")).toBeLessThan(
      section.indexOf("\nDetails"),
    );
  });

  it("states each one-line signal once — the summary line IS its detail", async () => {
    const section = healthOf(
      (
        await send({
          failedSources: ["nlb"],
          zeroFoundSources: ["mandai"],
          zeroStreaks: { mandai: 39 },
          expectedEmptySources: ["activesg"],
        })
      ).text,
    );
    expect(section.match(/activesg/g)).toHaveLength(1);
    expect(section.match(/mandai/g)).toHaveLength(1);
    expect(section.match(/nlb/g)).toHaveLength(1);
    // Nothing left to evidence, so no empty Details heading.
    expect(section).not.toMatch(/\nDetails/);
  });

  // PR #194 review: a check that did not run must say so rather than go
  // quiet. Its cause (a failed page, an empty page, a page cap) has its own
  // line; this one says what that cost, so it watches rather than escalates.
  const SKIPPED_CHECK = {
    source: "nparks",
    selector: "abandonedRows check",
    detail: "abandoned-row check skipped (read 5 of 16 pages)",
    skippedCheck: "abandonedRows",
    history: days(4),
  };

  it("files a skipped check under Watch, not as a parser break", async () => {
    const { subject, text } = await send({ structureWarnings: [SKIPPED_CHECK] });
    const section = healthOf(text);
    const watch = tier(section, "⚠️ Watch (1)");
    expect(watch).toContain(
      "  - nparks: abandoned-row check skipped (read 5 of 16 pages), so rows the listing " +
        "no longer names go unreported this run. 4 days running.",
    );
    expect(section).not.toContain("Parser structure changed");
    expect(section).not.toContain("parser could not read it");
    expect(subject).not.toContain("ACTION REQUIRED");
    expect(subject).not.toContain("parser structure changed");
  });

  // PR #327 review: a stored row whose card is still listed, but with no dates
  // now, is not abandoned, yet this run did not update it. It watches: a show
  // postponed to "To be announced" must not escalate the subject every day.
  const UNWRITTEN = {
    source: "sportshub",
    selector: "abandonedRows",
    detail:
      "1 active rows are still listed, but this run read no start date for them, so it did " +
      "not update them and the site keeps their stored start",
    sample: "an-evening-to-be-announced (stored 2027-01-10)",
    kind: "unwritten" as const,
    history: days(3),
  };

  it("files a stored row listed without dates under Watch, with its days running", async () => {
    const { subject, text } = await send({ structureWarnings: [UNWRITTEN] });
    const watch = tier(healthOf(text), "⚠️ Watch (1)");
    expect(watch).toContain(
      "  - sportshub: 1 active rows are still listed, but this run read no start date for " +
        "them, so it did not update them and the site keeps their stored start: " +
        "an-evening-to-be-announced (stored 2027-01-10). 3 days running.",
    );
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  // #872: SISTIC sells shows in Tokyo and Sydney too. The site leaves them out by choice, and the
  // digest says which every run, so that a show left out by mistake is seen.
  const OVERSEAS = [
    { id: "axs-one", sample: "One (Odaiba Big Top)", history: days(12) },
    { id: "axs-two", sample: "Two (Various Venues, Japan)", history: { ...days(1), isNew: true } },
  ].map(({ id, ...rest }) => ({
    source: "sistic",
    selector: "shows outside Singapore",
    detail: `${id} is outside Singapore, so it is not on the site`,
    subject: id,
    kind: "overseas" as const,
    ...rest,
  }));

  it("names the shows outside Singapore on one line that needs nobody", async () => {
    const { subject, text } = await send({ structureWarnings: OVERSEAS });
    expect(tier(healthOf(text), "✅ No action needed (1)")).toContain(
      "  - sistic: 2 shows outside Singapore are not on the site, by choice: " +
        "One (Odaiba Big Top); Two (Various Venues, Japan). 12 days running; 1 new since the last run.",
    );
    expect(healthOf(text)).not.toContain("Parser structure changed");
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  // PR #219 review: the Eventbrite 404 sweep HEADs up to 500 pages a run. A few
  // failures among them are network weather, so the sweep marks them
  // `scattered` and they watch; a block arrives without the mark and escalates.
  const SCATTERED = {
    source: "eventbrite",
    error: "The operation was aborted due to timeout",
    count: 2,
    urls: ["https://www.eventbrite.sg/e/1007", "https://www.eventbrite.sg/e/1009"],
    urlCount: 2,
    scattered: { checked: 500 },
    history: days(3),
  };

  it("files scattered fetch failures under Watch, with their urls in the details", async () => {
    const { subject, text } = await send({ fetchFailures: [SCATTERED] });
    const section = healthOf(text);
    const watch = tier(section, "⚠️ Watch (1)");
    expect(watch).toContain(
      "  - eventbrite: The operation was aborted due to timeout ×2 on 2 of 500 pages checked, " +
        "too few to be a block; those pages are checked again next run. 3 days running.",
    );
    expect(section).not.toContain("Needs action");
    expect(section).toContain("https://www.eventbrite.sg/e/1009");
    expect(subject).not.toContain("ACTION REQUIRED");
    expect(subject).not.toContain("blocked");
  });

  it("says Needs action exactly when the subject says ACTION REQUIRED", async () => {
    const cases: Partial<Health>[] = [
      TODAY,
      { structureWarnings: [SKIPPED_CHECK] },
      { structureWarnings: [UNWRITTEN] },
      { structureWarnings: OVERSEAS },
      { fetchFailures: [SCATTERED] },
      { fetchFailures: [{ ...SCATTERED, scattered: undefined }] },
      { structureWarnings: TODAY.structureWarnings!.filter((w) => w.truncation) },
      { fetchFailures: TODAY.fetchFailures },
      { zeroFoundSources: ["natgallery"], zeroStreaks: { natgallery: 1 } },
      { zeroFoundSources: ["mandai"], zeroStreaks: { mandai: 3 } },
      { occurrenceFallbackHits: 1 },
      { failedSources: ["nlb"] },
      { fetchFailures: [{ source: "x", status: 429, count: 1 }] },
      {
        ruleFailures: [
          { kind: "date", source: "esplanade", patternName: "r", error: "SyntaxError", count: 1 },
        ],
      },
      { ruleReadFailures: [{ kind: "date", source: "luma", error: "upstream timeout", count: 1 }] },
      {
        ruleReadFailures: [
          { kind: "category", source: "all sources", error: "upstream timeout", count: 1 },
        ],
      },
      { zeroStreaksReadFailure: { error: "fetch failed" } },
      { zeroStreaksReadFailure: { error: "" } },
      { zeroFoundSources: ["mandai"], zeroStreaksReadFailure: { error: "fetch failed" } },
      {
        expectedEmptySources: ["activesg"],
        eventbriteCleanup: { deleted: 4, checked: 120, cancelled: 2, failures: [] },
      },
      {
        eventbriteCleanup: {
          deleted: null,
          checked: 120,
          cancelled: 0,
          failures: [{ step: "purge", error: "statement timeout", count: 1 }],
        },
      },
    ];
    for (const c of cases) {
      const { subject, text } = await send(c);
      expect(text.includes("⛔ Needs action")).toBe(subject.includes("ACTION REQUIRED"));
    }
  });

  // #134: a failed date_format_rules read used to pass for "no rules", cached
  // for the run and said nowhere. The scrape goes on without them; this says so.
  it("names a source whose learned date rules could not be read", async () => {
    const { subject, text } = await send({
      ruleReadFailures: [
        { kind: "date", source: "luma", error: "upstream timeout", count: 3, history: days(6) },
      ],
    });
    expect(subject).toContain("ACTION REQUIRED");
    const section = healthOf(text);
    const act = tier(section, "⛔ Needs action (1)")!;
    expect(act).not.toBeNull();
    expect(act).toContain(
      "  - luma: its learned date rules could not be read from date_format_rules " +
        "(upstream timeout) ×3, so those dates fell back to the other parsers, or to " +
        "DeepSeek where those fail. 6 days running.",
    );
    expect(act).toMatch(/→ Check Supabase for the failed read/);
    expect(act).toMatch(
      /up to a cap, then parsed the rest of the source's dates without the rules/,
    );
    expect(text).toMatch(/Health:.*learned date rules could not be read: luma/);
    const details = section.slice(section.indexOf("\nDetails"));
    expect(details).toContain("Learned date rules that could not be read");
    expect(details).toContain("  - luma ×3: upstream timeout — 6 days running");
  });

  // #243: the same failure on price_patterns. The line has to name the table
  // and what the prices fell back to, or it reads as a date problem.
  it("names a source whose learned price rules could not be read", async () => {
    const { subject, text } = await send({
      ruleReadFailures: [
        { kind: "price", source: "mandai", error: "upstream timeout", count: 2, history: days(3) },
      ],
    });
    expect(subject).toContain("ACTION REQUIRED");
    const act = tier(healthOf(text), "⛔ Needs action (1)")!;
    expect(act).toContain(
      "  - mandai: its learned price rules could not be read from price_patterns " +
        "(upstream timeout) ×2, so those prices fell back to DeepSeek, or stayed empty. " +
        "3 days running.",
    );
    expect(act).toMatch(/then parsed the rest of the source's prices without the rules/);
    expect(text).toMatch(/Health:.*learned price rules could not be read: mandai/);
    const details = healthOf(text).slice(healthOf(text).indexOf("\nDetails"));
    expect(details).toContain("Learned price rules that could not be read (price_patterns;");
    expect(details).toContain("  - mandai ×2: upstream timeout — 3 days running");
    expect(details).not.toContain("date_format_rules");
  });

  it("says which table each failed read was, when date and price both failed", async () => {
    const { text } = await send({
      ruleReadFailures: [
        { kind: "date", source: "visitsg", error: "upstream timeout", count: 1 },
        { kind: "price", source: "visitsg", error: "upstream timeout", count: 1 },
      ],
    });
    const act = tier(healthOf(text), "⛔ Needs action (2)")!;
    expect(act).toContain(
      "visitsg: its learned date rules could not be read from date_format_rules",
    );
    expect(act).toContain("visitsg: its learned price rules could not be read from price_patterns");
    expect(text).toMatch(/Health:.*learned rules could not be read: visitsg/);
  });

  // #253: category_keywords is one table for every source, read whole, so its
  // failed read is one line for the run, not one per source.
  it("says the learned category rules could not be read, for every source", async () => {
    const { subject, text } = await send({
      ruleReadFailures: [
        {
          kind: "category",
          source: "all sources",
          error: "upstream timeout",
          count: 2,
          history: days(3),
        },
      ],
    });
    expect(subject).toContain("ACTION REQUIRED");
    const act = tier(healthOf(text), "⛔ Needs action (1)")!;
    expect(act).toContain(
      "  - all sources: the learned category rules could not be read from category_keywords " +
        "(upstream timeout) ×2, so those events were categorised by the built-in keywords " +
        "alone, or by DeepSeek where those look wrong, over any category a learned rule " +
        "gave them. 3 days running.",
    );
    expect(act).toMatch(
      /→ Check Supabase for the failed read\. The run read the table again for later batches, up to a cap, then categorised the rest of its events without the rules\./,
    );
    expect(text).toMatch(/Health:.*learned category rules could not be read: all sources/);
    const details = healthOf(text).slice(healthOf(text).indexOf("\nDetails"));
    expect(details).toContain(
      "Learned category rules that could not be read (category_keywords; each failed read " +
        "was a batch of events categorised without them):",
    );
    expect(details).toContain("  - all sources ×2: upstream timeout — 3 days running");
  });

  // #238: a failed scraper_runs read came back as `{}`, the answer for "no
  // source is dry", so a long outage read "may be a quiet day", the subject
  // stayed calm, and nothing said the read had failed.
  it("says the day counts could not be read, and calls no dry source a quiet day", async () => {
    const { subject, text } = await send({
      zeroFoundSources: ["sportshub"],
      zeroStreaks: {},
      zeroStreaksReadFailure: { error: "canceling statement due to statement timeout" },
    });
    expect(subject).toContain("ACTION REQUIRED");
    const section = healthOf(text);
    const act = tier(section, "⛔ Needs action (1)")!;
    expect(act).not.toBeNull();
    expect(act).toContain(
      "  - scraper_runs: the run history could not be read " +
        "(canceling statement due to statement timeout), so a 0-event line cannot say " +
        "how many days running, and cannot escalate however long the source has been dry.",
    );
    expect(act).toMatch(/→ Check Supabase for the failed read; the next run reads it again/);
    expect(section).toContain(
      "  - sportshub: 0 events this run; how many days running is unknown " +
        "(the run history could not be read).",
    );
    expect(section).not.toMatch(/quiet day/);
    expect(text).toMatch(/Health:.*dry-day counts could not be read from scraper_runs/);
  });

  it("reports a failed scraper_runs read on a run with no dry source", async () => {
    const { subject, text } = await send({ zeroStreaksReadFailure: { error: "fetch failed" } });
    expect(subject).toContain("ACTION REQUIRED");
    expect(tier(healthOf(text), "⛔ Needs action (1)")).toContain(
      "  - scraper_runs: the run history could not be read (fetch failed)",
    );
  });

  // An empty error message is still a failed read: a truthiness test on the
  // message read a gateway 504 with an empty body as no failure.
  it("reports a failed scraper_runs read whose error message is empty", async () => {
    const { subject, text } = await send({
      zeroFoundSources: ["sportshub"],
      zeroStreaksReadFailure: { error: "" },
    });
    expect(subject).toContain("ACTION REQUIRED");
    expect(tier(healthOf(text), "⛔ Needs action (1)")).toContain(
      "  - scraper_runs: the run history could not be read",
    );
    expect(healthOf(text)).not.toMatch(/quiet day/);
  });

  // CLAUDE.md rule 3: day 1 and day 60 of a failing read must not read alike.
  it("says how many days the scraper_runs read has failed", async () => {
    const { text } = await send({
      zeroStreaksReadFailure: {
        error: "statement timeout",
        history: { days: 2, atLeast: false, isNew: false },
      },
    });
    expect(tier(healthOf(text), "⛔ Needs action (1)")).toMatch(
      /scraper_runs: the run history could not be read \(statement timeout\).* 2 days running\./,
    );
  });

  // #116: the Eventbrite ToS purge and the 404 sweep wrote to the database
  // and, when the write failed, only said so in the run log.
  it("names each failed Eventbrite cleanup step under Needs action", async () => {
    const { subject, text } = await send({
      eventbriteCleanup: {
        deleted: null,
        checked: null,
        cancelled: 0,
        failures: [
          { step: "purge", error: "statement timeout", count: 1, history: days(2) },
          { step: "sweep-read", error: "fetch failed", count: 1 },
        ],
      },
    });
    expect(subject).toContain("ACTION REQUIRED");
    const act = tier(healthOf(text), "⛔ Needs action (2)")!;
    expect(act).not.toBeNull();
    expect(act).toContain(
      "  - eventbrite: the ToS purge could not delete ended events (statement timeout), so " +
        "ended Eventbrite rows stay in the database, which Eventbrite's API terms (§3.1) " +
        "forbid. 2 days running.",
    );
    expect(act).toContain(
      "  - eventbrite: the 404 sweep could not read its rows (fetch failed), so no Eventbrite " +
        "page was checked for deletion this run.",
    );
    expect(act).toMatch(/→ Check Supabase for the failed delete/);
    expect(text).toMatch(/Health:.*Eventbrite cleanup failed: purge, sweep-read/);
  });

  it("counts the rows a failed cancel write left on the site", async () => {
    const { text } = await send({
      eventbriteCleanup: {
        deleted: 0,
        checked: 120,
        cancelled: 1,
        failures: [{ step: "cancel", error: "permission denied", count: 2 }],
      },
    });
    expect(tier(healthOf(text), "⛔ Needs action (1)")).toContain(
      "  - eventbrite: 2 rows whose Eventbrite page now 404s could not be marked cancelled " +
        "(permission denied), so they stay on the site with a dead link.",
    );
  });

  it("reports the cleanup's counts under No action needed, leaving out a step that failed", async () => {
    const clean = await send({
      expectedEmptySources: ["activesg"],
      eventbriteCleanup: { deleted: 4, checked: 120, cancelled: 2, failures: [] },
    });
    expect(clean.subject).not.toContain("ACTION REQUIRED");
    expect(tier(healthOf(clean.text), "✅ No action needed")).toContain(
      "  - eventbrite: the ToS purge deleted 4 ended rows; the 404 sweep checked 120 rows " +
        "and cancelled 2.",
    );

    const failed = await send({
      eventbriteCleanup: {
        deleted: null,
        checked: 120,
        cancelled: 0,
        failures: [{ step: "purge", error: "statement timeout", count: 1 }],
      },
    });
    expect(tier(healthOf(failed.text), "✅ No action needed")).toContain(
      "  - eventbrite: the 404 sweep checked 120 rows and cancelled 0.",
    );
  });

  // #393 review: past 500 active rows the 404 sweep's cap is on every run.
  // Read as "listing truncated by our fetch budget" (wrong: the listing was
  // read in full), it took the headline above a failed cleanup, a learned
  // rule that threw and a zero-event source, so the subject said the same
  // thing every day whatever else broke.
  describe("the Eventbrite 404 sweep's budget line", () => {
    const sweepCap = {
      source: "eventbrite",
      selector: EVENTBRITE_SWEEP_BUDGET_SELECTOR,
      detail:
        "404 sweep budget of 500 a run: checked 500 of 1201 active future rows, " +
        "so a row waits about 3 days between checks",
      truncation: "budget" as const,
      history: days(4),
    };

    it("names the sweep and its numbers, still escalating", async () => {
      const { subject, text } = await send({ structureWarnings: [sweepCap] });
      expect(subject).toContain("ACTION REQUIRED");
      expect(text).toMatch(
        /Health:.*eventbrite 404 sweep budget of 500 a run: checked 500 of 1201 active future rows/,
      );
      expect(text).not.toMatch(/Health:.*listing truncated/);
    });

    it.each<[string, Partial<Health>, RegExp]>([
      [
        "a failed cleanup step",
        {
          eventbriteCleanup: {
            deleted: 0,
            checked: 500,
            cancelled: 0,
            failures: [{ step: "cancel", error: "permission denied", count: 1 }],
          },
        },
        /Health:.*Eventbrite cleanup failed: cancel/,
      ],
      [
        "a learned rule that threw",
        {
          ruleFailures: [
            { kind: "date", source: "esplanade", patternName: "p", error: "boom", count: 1 },
          ],
        },
        /Health:.*learned date rules threw: esplanade/,
      ],
      [
        "a source that found nothing",
        { zeroFoundSources: ["natgallery"], zeroStreaks: { natgallery: 1 } },
        /Health:.*zero events: natgallery/,
      ],
    ])("gives the headline to %s on the same run", async (_what, other, headline) => {
      const { subject, text } = await send({ ...other, structureWarnings: [sweepCap] });
      expect(subject).toContain("ACTION REQUIRED");
      expect(text).toMatch(headline);
      // The cap is still listed, under Needs action.
      expect(tier(healthOf(text), "⛔ Needs action")).toContain("404 sweep budget of 500 a run");
    });
  });

  // #91: a learned date rule that throws parses nothing, so its texts fall
  // back to the other parsers, or to a paid DeepSeek call where those fail. On 2026-08-10
  // all 244 rules were found throwing; nothing had said so for months.
  it("names a learned date rule that threw, and where to turn it off", async () => {
    const { subject, text } = await send({
      ruleFailures: [
        {
          kind: "date",
          source: "esplanade",
          patternName: "esplanade_mdy_slash",
          error: "SyntaxError: Unexpected end of input",
          count: 3,
        },
      ],
    });
    expect(subject).toContain("ACTION REQUIRED");
    const section = healthOf(text);
    const act = tier(section, "⛔ Needs action (1)")!;
    expect(act).not.toBeNull();
    expect(act).toContain(
      '  - esplanade: the learned date rule "esplanade_mdy_slash" threw an error instead ' +
        "of parsing (SyntaxError: Unexpected end of input) ×3, so those dates fell back to " +
        "the other parsers, or to DeepSeek where those fail.",
    );
    expect(act).toMatch(/→ Fix or deactivate it in \/admin\/rules/);
    // The AT A GLANCE line names the reason the subject escalated.
    expect(text).toMatch(/Health:.*learned date rules threw: esplanade/);
  });

  // #130: a learned price rule that throws extracts no price, so the event
  // falls to a paid DeepSeek call or keeps no price. It is fixed elsewhere.
  it("names a learned price rule that threw apart from a date rule of the same source", async () => {
    const { subject, text } = await send({
      ruleFailures: [
        {
          kind: "price",
          source: "visitsg",
          patternName: "tiered_sgd",
          error: "Error: text.match(...) is null",
          count: 2,
        },
        { kind: "date", source: "visitsg", patternName: "visitsg_dmy", error: "boom", count: 1 },
      ],
    });
    expect(subject).toContain("ACTION REQUIRED");
    const section = healthOf(text);
    const act = tier(section, "⛔ Needs action (2)")!;
    expect(act).not.toBeNull();
    expect(act).toContain(
      '  - visitsg: the learned price rule "tiered_sgd" threw an error instead of parsing ' +
        "(Error: text.match(...) is null) ×2, so those prices fell back to DeepSeek, " +
        "or stayed empty.",
    );
    expect(act).toMatch(/→ Fix or deactivate it in \/admin\/price-patterns/);
    expect(act).toContain('  - visitsg: the learned date rule "visitsg_dmy" threw');
    const details = section.slice(section.indexOf("\nDetails"));
    expect(details).toContain("Learned price rules that threw (price_patterns;");
    expect(details).toContain("  - visitsg / tiered_sgd ×2: Error: text.match(...) is null");
    expect(details).toContain("Learned date rules that threw (date_format_rules;");
    expect(text).toMatch(/Health:.*learned rules threw: visitsg/);
  });

  it("gives one line per source however many of its rules threw, and lists them in the details", async () => {
    const section = healthOf(
      (
        await send({
          ruleFailures: [
            ...Array.from({ length: 7 }, (_, i) => ({
              kind: "date" as const,
              source: "esplanade",
              patternName: `esplanade_rule_${i}`,
              error: "SyntaxError: Function statements require a function name",
              count: 2,
            })),
            { kind: "date", source: "sistic", patternName: "sistic_rule", error: "boom", count: 1 },
          ],
        })
      ).text,
    );
    const act = tier(section, "⛔ Needs action (2)")!;
    expect(act).not.toBeNull();
    expect(act).toContain(
      "  - esplanade: 7 learned date rules threw an error instead of parsing (×14 in all), " +
        "so those dates fell back to the other parsers, or to DeepSeek where those fail.",
    );
    expect(act).toContain('  - sistic: the learned date rule "sistic_rule" threw');
    const details = section.slice(section.indexOf("\nDetails"));
    expect(details).toContain("Learned date rules that threw");
    expect(details).toContain(
      "  - esplanade / esplanade_rule_0 ×2: SyntaxError: Function statements require a function name",
    );
    expect(details).toContain("  - sistic / sistic_rule: boom");
    // Bounded, like the url lists: the count of the rest stays true.
    expect(details).toContain("esplanade_rule_4");
    expect(details).not.toContain("esplanade_rule_5");
    expect(details).toContain("      … +2 more esplanade rules");
  });

  // CLAUDE.md "A warning needs a duration": a rule broken for 60 days must not
  // read like one that broke this morning.
  it("says how long a learned rule has been throwing, and leads with the oldest", async () => {
    const section = healthOf(
      (
        await send({
          fetchFailures: [
            {
              source: "nlb",
              status: 403,
              count: 1,
              history: { days: 1, atLeast: false, isNew: true },
            },
          ],
          ruleFailures: [
            {
              kind: "date",
              source: "esplanade",
              patternName: "esplanade_mdy",
              error: "boom",
              count: 1,
              history: days(6),
            },
          ],
        })
      ).text,
    );
    const act = tier(section, "⛔ Needs action (2)")!;
    expect(act).toContain(
      '  - esplanade: the learned date rule "esplanade_mdy" threw an error instead of parsing ' +
        "(boom), so those dates fell back to the other parsers, or to DeepSeek where those fail. " +
        "6 days running.",
    );
    expect(act.indexOf("esplanade:")).toBeLessThan(act.indexOf("nlb:"));
    const details = section.slice(section.indexOf("\nDetails"));
    expect(details).toContain("  - esplanade / esplanade_mdy: boom — 6 days running");
  });

  it("gives a source's line the age of its oldest broken rule and counts the new ones", async () => {
    const section = healthOf(
      (
        await send({
          ruleFailures: [
            {
              kind: "date",
              source: "esplanade",
              patternName: "a",
              error: "x",
              count: 1,
              history: days(2),
            },
            {
              kind: "date",
              source: "esplanade",
              patternName: "b",
              error: "x",
              count: 1,
              history: days(9),
            },
            {
              kind: "date",
              source: "esplanade",
              patternName: "c",
              error: "x",
              count: 1,
              history: { days: 1, atLeast: false, isNew: true },
            },
          ],
        })
      ).text,
    );
    expect(tier(section, "⛔ Needs action (1)")).toContain(
      "or to DeepSeek where those fail. 9 days running; 1 new since the last run.",
    );
  });

  it("colours the tier headings in the HTML part", async () => {
    const { html } = await send(TODAY);
    expect(html).toMatch(/<b style="color:#cf222e">⛔ Needs action \(1\):<\/b>/);
    expect(html).toMatch(/<b style="color:#1a7f37">✅ No action needed \(3\):<\/b>/);
    expect(html).toMatch(/<b>Details[^<]*<\/b>/);
  });
});
