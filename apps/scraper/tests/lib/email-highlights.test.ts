/**
 * Digest readability: the AT A GLANCE text block + the HTML alternative part.
 *
 * WHY THIS EXISTS. The digest was text-only and every number rendered at the
 * same visual weight, so the figures an operator actually acts on — how many
 * events landed, and what DeepSeek charged for them — had to be found by
 * reading past ~150 lines of per-event logs. The 2026-08-24 silent-break
 * post-mortem already established the general failure: a line that never
 * changes stops being read. Volume + spend are the two the operator was asked
 * to prioritise, so they lead the summary and are the only figures the HTML
 * part renders as large stat tiles.
 *
 * The invariant these tests pin is that the summary AGREES with the detail
 * sections. A TL;DR that drifts from the body is worse than no TL;DR, because
 * it is the half that gets believed. Every headline number here is therefore
 * asserted against the same digest that produces the detail lines.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ScrapeDigest } from "../../src/lib/digest/email.js";

describe("digest highlights", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.ADMIN_EMAIL = "admin@example.com";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.RESEND_API_KEY;
    delete process.env.ADMIN_EMAIL;
  });

  function mockSend() {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", mockFetch);
    return mockFetch;
  }

  function sentBody(mockFetch: ReturnType<typeof mockSend>) {
    return JSON.parse(mockFetch.mock.calls[0][1].body as string);
  }

  /** Mirrors the shape of the real 2026-08-31 digest the request came from. */
  function makeDigest(overrides: Partial<ScrapeDigest> = {}): ScrapeDigest {
    return {
      totalProcessed: 1674,
      date: {
        autoResolved: [
          {
            title: "Singapore Tennis Open 2026",
            source: "sportshub",
            time: "2026-09-20T16:00:00+00:00",
            ruleSaved: false,
          },
        ],
        needsReview: [],
        rulesSaved: 0,
        activeRuleCount: 47,
        activeSourceCount: 7,
      },
      category: {
        fixed: [
          {
            title: "SSO Chamber Series: Divertissement",
            source: "sistic",
            oldCategory: ["others"],
            newCategory: ["music"],
          },
        ],
        rulesSaved: 20,
      },
      price: { fixed: [], rulesSaved: 0 },
      ruleSaveFailures: [],
      deepseek: {
        total_api_calls: 4,
        date_calls_by_source: {},
        price_calls_by_source: {},
        category_batches: 4,
        category_events: 58,
        total_tokens: { total: 35_384, prompt: 8_268, completion: 27_116 },
        date_cache_hits_by_source: { sistic: 10, eventbrite: 9, sportshub: 7 },
        category_cache_hits_by_source: { sistic: 45, eventbrite: 37, meetup: 21 },
      } as ScrapeDigest["deepseek"],
      ...overrides,
    };
  }

  describe("AT A GLANCE text block", () => {
    it("leads the body so the headline numbers precede the detail sections", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const text = sentBody(mockFetch).text as string;
      expect(text).toContain("AT A GLANCE");
      // Must sit above the first detail section, or it is not a summary.
      expect(text.indexOf("AT A GLANCE")).toBeLessThan(text.indexOf("──── Date / Time ────"));
    });

    it("shows volume totals with thousands separators", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const text = sentBody(mockFetch).text as string;
      // 1674 unseparated is the figure that got lost in the old header.
      expect(text).toMatch(/1,674 events processed/);
      expect(text).toMatch(/Date:.*1 auto-resolved/);
      expect(text).toMatch(/Category:.*1 reclassified/);
    });

    it("shows DeepSeek spend and the cache hits that avoided spend", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const text = sentBody(mockFetch).text as string;
      // 10+9+7 date + 45+37+21 category = 129 calls not made.
      expect(text).toMatch(/DeepSeek:.*4 calls/);
      expect(text).toMatch(/35,384 tok/);
      expect(text).toMatch(/129 cache hits saved/);
    });

    it("surfaces a health alert in the summary, not only 100 lines down", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          health: {
            failedSources: [],
            zeroFoundSources: [],
            occurrenceFallbackHits: 0,
            fetchFailures: [{ source: "esplanade", status: 404, count: 7 }],
            expectedEmptySources: ["activesg"],
          },
        }),
      );

      const text = sentBody(mockFetch).text as string;
      const glance = text.slice(text.indexOf("AT A GLANCE"), text.indexOf("⚠️  Scraper Health"));
      expect(glance).toMatch(/Health/);
    });

    it("omits the DeepSeek line entirely when no DeepSeek work happened", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest({ deepseek: undefined }));

      const text = sentBody(mockFetch).text as string;
      const glance = text.slice(text.indexOf("AT A GLANCE"), text.indexOf("──── Date / Time"));
      // A "0 calls" line would be a number that never changes — the exact
      // thing that trains an operator to stop reading.
      expect(glance).not.toMatch(/DeepSeek/);
    });
  });

  describe("HTML part", () => {
    it("sends an html body alongside the text one", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const body = sentBody(mockFetch);
      // Both parts, so a text-only client keeps the format it has today.
      expect(typeof body.text).toBe("string");
      expect(typeof body.html).toBe("string");
      expect(body.html).toMatch(/^<!doctype html>/i);
    });

    it("declares utf-8 so the ⚠️ / ▸ / ──── glyphs are not mojibake", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          health: {
            failedSources: [],
            zeroFoundSources: [],
            occurrenceFallbackHits: 0,
            fetchFailures: [{ source: "esplanade", status: 404, count: 7 }],
          },
        }),
      );

      const html = sentBody(mockFetch).html as string;
      // Caught in a real browser: with no charset the client fell back to
      // Latin-1 and "⚠️" rendered as "âš ï¸", the section rules as "â€".
      expect(html).toMatch(/<meta charset="utf-8">/i);
      expect(html.indexOf("charset")).toBeLessThan(html.indexOf("<body"));
    });

    it("renders volume and spend as prominent stat tiles", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      expect(html).toContain("1,674");
      expect(html).toContain("35,384");
      // Inline styles only — Gmail strips <style> blocks in many contexts.
      expect(html).not.toContain("<style");
      expect(html).toMatch(/style="/);
    });

    it("escapes event titles so upstream text cannot inject markup", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          category: {
            fixed: [
              {
                title: '<img src=x onerror=alert(1)>"&',
                source: "onepa",
                oldCategory: ["others"],
                newCategory: ["family"],
              },
            ],
            rulesSaved: 0,
          },
        }),
      );

      const html = sentBody(mockFetch).html as string;
      // Scraped titles are untrusted input; the digest must not become an
      // injection sink just because it gained an HTML part.
      expect(html).not.toContain("<img src=x");
      expect(html).toContain("&lt;img src=x");
      expect(html).toContain("&amp;");
    });

    it("does not repeat the text summary below the tiles", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const body = sentBody(mockFetch);
      // The tiles ARE the summary in the HTML part; the text block underneath
      // said the same thing twice. The text part must still keep it.
      expect(body.html).not.toContain("AT A GLANCE");
      expect(body.text).toContain("AT A GLANCE");
    });

    it("bolds section headers so the body is scannable", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const body = sentBody(mockFetch);
      // The ──── rules were a plain-text stand-in for a heading; in the HTML part
      // they are promoted to a real one with a coloured underline.
      expect(body.html).toMatch(
        /<h2 style="font:700 20px[^"]*color:#8250df[^"]*">Date \/ Time<\/h2>/,
      );
      // The TEXT part keeps the ──── rules.
      expect(body.text).toContain("──── Date / Time ────");
    });

    it("emphasises counts and token figures inside the detail body", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // "Auto-resolved: 1" — the number carries the meaning, not the label.
      expect(html).toMatch(/Auto-resolved:\s*<b[^>]*>1<\/b>/);
      // Token counts are the spend signal the operator asked to prioritise.
      expect(html).toMatch(/<b[^>]*>35,384<\/b>/);
    });

    it("greys out zero counts so only non-zero rows draw the eye", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // "Needs review:  0" is the healthy steady state. Bolding it in the same
      // weight as a real 12 would train the reader to ignore both.
      expect(html).toMatch(/Needs review:\s*<span style="color:#8c959f">0<\/span>/);
    });

    it("colours a needs-review count red when it is non-zero", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          date: {
            autoResolved: [],
            needsReview: [{ title: "Mystery", source: "onepa", rawText: "TBD", confidence: 30 }],
            rulesSaved: 0,
          },
        }),
      );

      const html = sentBody(mockFetch).html as string;
      expect(html).toMatch(/Needs review:\s*<b style="color:#cf222e">1<\/b>/);
    });

    it("highlights source names so a per-source pattern is visible", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      // Price fix included so BOTH surfaces are exercised: the promoted tables
      // (Source column) and the prose that stays in the <pre>.
      await sendScrapeDigest(
        makeDigest({
          price: {
            fixed: [
              {
                title: "Jazz Night",
                source: "sistic",
                oldPrice: { min: null, max: null, isFree: false },
                newPrice: { min: 25, max: 80, currency: "SGD" },
              },
            ],
            rulesSaved: 0,
          },
        }),
      );

      const html = sentBody(mockFetch).html as string;
      // Scanning for one repeated source is how a single broken scraper gets
      // spotted. It is blue in BOTH surfaces: a "(source)" run in the prose that
      // stays in the <pre>, and a Source column cell in the promoted tables.
      expect(html).toMatch(/<span style="color:#0969da">sportshub<\/span>/);
      // Still parenthesised-and-blue where the prose form survives.
      expect(html).toMatch(/<span style="color:#0969da">\(sistic\)<\/span>/);
    });

    it("marks ⚠️ / ⛔ alert lines in the health section", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          health: {
            failedSources: [],
            zeroFoundSources: ["mandai"],
            zeroStreaks: { mandai: 39 },
            occurrenceFallbackHits: 0,
          },
        }),
      );

      const html = sentBody(mockFetch).html as string;
      // The action line must not render at body weight — it is the one line the
      // 2026-08-24 post-mortem was about. Since 2026-12-15 it is the summary's
      // "⛔ Needs action" tier heading, which replaced the in-body
      // "ACTION REQUIRED — dry for 3+ consecutive days" line.
      expect(html).toMatch(/<b style="color:#cf222e">⛔ Needs action \(1\):<\/b>/);
      expect(html).toContain("mandai: 0 events for 39 days running.");
    });

    it("highlights the cache-hit COUNT, not the literal word '(saved)'", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const body = sentBody(mockFetch);
      const html = body.html as string;
      // Caught in-browser: the generic `(source)` rule matched "(saved)" in
      // "Date cache hits (saved): 26", colouring the word blue as if it were a
      // scraper and leaving the number — the actual signal — unhighlighted. The
      // line is now a table, but the guard still matters for the TEXT part and
      // for the header cell, which carries the same literal "(saved)".
      expect(html).not.toContain('<span style="color:#0969da">(saved)</span>');
      // Per-source counts are green in their cells (the table has no aggregate
      // row; the "26" total lives in the text part and the Calls-avoided tile).
      expect(html).toMatch(/<b style="color:#1a7f37">45<\/b>/);
      expect(body.text).toContain("Date cache hits (saved): 26");
    });

    it("keeps padEnd-aligned columns intact despite bold numbers", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // Caught in-browser: the bold face of most monospace stacks is not
      // metric-compatible with the regular face, so a bolded number shifted
      // every column to its right ("Rules saved", "TOTAL"). Tabular figures pin
      // digit advance width across weights.
      expect(html).toMatch(/<pre[^>]*font-variant-numeric:tabular-nums/);
    });

    it("colours section headers so each block is distinguishable at a glance", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // Each section gets its own hue, so scrolling to "the money section" is a
      // colour jump, not a read. Now on the real heading + its underline.
      expect(html).toMatch(/<h2 style="[^"]*color:#8250df[^"]*">Date \/ Time</);
      expect(html).toMatch(/<h2 style="[^"]*color:#bf3989[^"]*">Category</);
      expect(html).toMatch(/<h2 style="[^"]*color:#0f7c81[^"]*">DeepSeek API</);
    });

    it("colours the category transition so old and new are told apart", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // From → To: the NEW label is the decision worth reading; the old one is
      // context. Same weight for both made the line a wall. Now table cells, so
      // the values carry no brackets.
      expect(html).toMatch(/<span style="color:#8c959f">others<\/span>/);
      expect(html).toMatch(/<b style="color:#bf3989">music<\/b>/);
    });

    it("colours resolved timestamps so a wrong year is visible", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // A mis-parsed date is the single most common data defect in this project;
      // the resolved timestamp is what an operator eyeballs for it. The table
      // cell drops the redundant seconds/offset that every row repeats.
      //
      // SPEC CHANGE (2026-09-05): this expected "2026-09-20 16:00", the literal
      // digits of the fixture. That fixture is a real live value — the cached
      // `timestamptz` for Singapore Tennis Open 2026, whose raw text reads
      // "21 - 27 Sep 2026" — and 16:00Z IS SGT midnight on the 21st. So the old
      // expectation encoded the off-by-one-day the column exists to expose. The
      // cell now converts to SGT instead of slicing ISO digits.
      expect(html).toMatch(/<b style="color:#8250df">2026-09-21 00:00<\/b>/);
      // The TEXT part keeps the full ISO string.
      expect(sentBody(mockFetch).text).toContain("2026-09-20T16:00:00+00:00");
    });

    it("colours call outcomes green or red by result", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          deepseek: {
            total_api_calls: 2,
            date_calls_by_source: {},
            price_calls_by_source: {},
            category_batches: 0,
            category_events: 0,
            total_tokens: { total: 900, prompt: 400, completion: 500 },
            calls: [
              {
                source: "sistic",
                title: "A",
                kind: "date",
                outcome: "resolved",
                usage: { total: 500, prompt: 200, completion: 300 },
              },
              {
                source: "onepa",
                title: "B",
                kind: "date",
                outcome: "failed",
                usage: { total: 400, prompt: 200, completion: 200 },
              },
            ],
          } as ScrapeDigest["deepseek"],
        }),
      );

      const html = sentBody(mockFetch).html as string;
      expect(html).toMatch(/<b style="color:#1a7f37">resolved<\/b>/);
      expect(html).toMatch(/<b style="color:#cf222e">failed<\/b>/);
    });

    it("dims one-off and highlights a saved rule", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          date: {
            autoResolved: [
              { title: "A", source: "sistic", time: "2026-09-20T16:00:00+00:00", ruleSaved: true },
              {
                title: "B",
                source: "sportshub",
                time: "2026-09-21T16:00:00+00:00",
                ruleSaved: false,
              },
            ],
            needsReview: [],
            rulesSaved: 1,
          },
        }),
      );

      const body = sentBody(mockFetch);
      const html = body.html as string;
      // A learned rule stops future DeepSeek spend — that is the good outcome
      // and should read as such; one-off is the unremarkable default. Now the
      // "Rule" column of the auto-resolved table.
      expect(html).toMatch(/<b style="color:#1a7f37">saved<\/b>/);
      expect(html).toMatch(/<span style="color:#8c959f">one-off<\/span>/);
      // The TEXT part keeps its bracketed markers.
      expect(body.text).toContain("[rule saved]");
      expect(body.text).toContain("[one-off]");
    });

    it("keeps quoted event titles legible against the coloured metadata", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      // Asserted on the PRICE list, which stays in the <pre>. The date and
      // category lists are now tables, where the title is a cell rather than a
      // quoted span.
      await sendScrapeDigest(
        makeDigest({
          price: {
            fixed: [
              {
                title: "Jazz at the Bay",
                source: "sistic",
                oldPrice: { min: null, max: null, isFree: false },
                newPrice: { min: 25, max: 80, currency: "SGD" },
              },
            ],
            rulesSaved: 0,
          },
        }),
      );

      const html = sentBody(mockFetch).html as string;
      // The title is the thing being talked about; it should not be the only
      // uncoloured token on a line full of colour.
      expect(html).toMatch(/<span style="color:#1f2328">&quot;Jazz at the Bay&quot;<\/span>/);
    });

    describe("token figures", () => {
      /**
       * Spend is one of the two axes the operator asked to prioritise, and a
       * token count appears in FIVE distinct shapes across the digest. Earlier
       * passes only caught two of them, so the grand total — the one number that
       * says what the run cost — rendered in plain black while its label was
       * amber. Each shape gets its own case so a renderer change cannot quietly
       * drop one back to body weight.
       */
      it("colours the grand total after 'Total tokens:'", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        expect(html).toContain(
          '<b style="color:#0f7c81">Total tokens</b>: <b style="color:#0f7c81">35,384</b>',
        );
      });

      it("colours the in / out breakdown, not just the total", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        // out ≫ in is the signature of the rule-generation cost blowup that
        // commit ec034b1d was about, so the split must be readable at a glance.
        expect(html).toMatch(/in <b style="color:#0f7c81">8,268<\/b>/);
        expect(html).toMatch(/out <b style="color:#0f7c81">27,116<\/b>/);
      });

      it("colours per-call 'N tok' figures in the call log", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(
          makeDigest({
            deepseek: {
              total_api_calls: 1,
              date_calls_by_source: {},
              price_calls_by_source: {},
              category_batches: 0,
              category_events: 0,
              total_tokens: { total: 12_306, prompt: 2_800, completion: 9_506 },
              calls: [
                {
                  source: "category-batch",
                  title: "20 events",
                  kind: "category",
                  outcome: "resolved",
                  usage: { total: 12_306, prompt: 2_800, completion: 9_506 },
                },
              ],
            } as ScrapeDigest["deepseek"],
          }),
        );

        const body = sentBody(mockFetch);
        // The call log is now a table, so the figure is a right-aligned cell
        // rather than an "N tok" run of text.
        expect(body.html).toMatch(/<b style="color:#0f7c81">12,306<\/b>/);
        // The TEXT part keeps the "N tok" form.
        expect(body.text).toContain("12,306 tok");
      });

      it("colours the TOTAL row of the per-source token table", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(
          makeDigest({
            deepseek: {
              total_api_calls: 4,
              date_calls_by_source: {},
              price_calls_by_source: {},
              category_batches: 0,
              category_events: 0,
              total_tokens: { total: 35_384, prompt: 8_268, completion: 27_116 },
              token_usage_by_source: {
                "category-batch": {
                  category: { calls: 4, total: 35_384, prompt: 8_268, completion: 27_116 },
                },
              },
            } as ScrapeDigest["deepseek"],
          }),
        );

        const body = sentBody(mockFetch);
        const html = body.html as string;
        expect(html).toMatch(/<b style="color:#0f7c81">TOTAL<\/b>/);
        // The per-source row's own total must also carry the spend colour.
        expect(html).toMatch(/<b style="color:#0f7c81">35,384<\/b>/);
        // The TEXT part keeps its aligned TOTAL row.
        expect(body.text).toMatch(/TOTAL\s+35,384/);
      });

      it("renders an unknown cost as '?' without inventing a number", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(
          makeDigest({
            deepseek: {
              total_api_calls: 1,
              date_calls_by_source: {},
              price_calls_by_source: {},
              category_batches: 0,
              category_events: 0,
              date_cache_hits_by_source: { sistic: 1 },
              calls: [{ source: "sistic", title: "A", kind: "date", outcome: "resolved" }],
            } as ScrapeDigest["deepseek"],
          }),
        );

        const body = sentBody(mockFetch);
        // A provider that omitted `usage` must not read as a free call, and "?"
        // must not be bolded as though it were a figure. In the table it is a
        // dimmed cell; the text part keeps "? tok".
        expect(body.html).toContain('<span style="color:#8c959f">?</span>');
        expect(body.html).not.toMatch(/<b[^>]*>\?<\/b>/);
        expect(body.text).toContain("? tok");
      });

      it("uses a hue distinct from the health warning", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(
          makeDigest({
            health: {
              failedSources: [],
              zeroFoundSources: [],
              occurrenceFallbackHits: 0,
              fetchFailures: [{ source: "esplanade", status: 404, count: 7 }],
            },
          }),
        );

        const html = sentBody(mockFetch).html as string;
        // The reason this colour was changed: amber meant BOTH "a source needs
        // attention" and "this is what the run cost" — unrelated facts sitting
        // two lines apart, so scanning for one kept landing on the other.
        expect(html).toMatch(/<b style="color:#9a6700">⚠️  Scraper Health ⚠️<\/b>/);
        expect(html).toMatch(/<h2 style="[^"]*color:#0f7c81[^"]*">DeepSeek API</);
        // Spend must never reuse the warning hue again.
        expect(html).not.toMatch(/<b style="color:#9a6700">[\d,]+<\/b> tok/);
      });

      it("leaves non-token numbers alone", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        // Teal is the SPEND colour. A cache-hit count is a saving, not a cost,
        // and stays green — otherwise the one hue stops meaning "money".
        expect(html).toMatch(/<b style="color:#1a7f37">45<\/b>/);
        expect(html).not.toMatch(/<b style="color:#0f7c81">45<\/b>/);
      });
    });

    it("keeps a title containing a quote character in ONE span", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      // Asserted on the PRICE list — still rendered as prose in the <pre>, so it
      // is the surface where the quote-pairing rule still applies.
      await sendScrapeDigest(
        makeDigest({
          price: {
            fixed: [
              {
                title: 'The "Best" Show',
                source: "sistic",
                oldPrice: { min: null, max: null, isFree: false },
                newPrice: { min: 10, max: 20, currency: "SGD" },
              },
            ],
            rulesSaved: 0,
          },
        }),
      );

      const html = sentBody(mockFetch).html as string;
      // Pairing on quotes alone split such a title into two mis-coloured spans
      // and left the middle uncoloured. The whole title must stay in one span.
      expect(html).toContain(
        '<span style="color:#1f2328">&quot;The &quot;Best&quot; Show&quot;</span>',
      );
    });

    it("highlights after escaping, so markup in a title cannot become live", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          category: {
            // A title crafted to look like the highlighter's own output.
            fixed: [
              {
                title: '<b style="color:#cf222e">42</b>',
                source: "onepa",
                oldCategory: ["others"],
                newCategory: ["family"],
              },
            ],
            rulesSaved: 0,
          },
        }),
      );

      const html = sentBody(mockFetch).html as string;
      // Order matters: escape THEN highlight. Highlighting first would let a
      // scraped title inject real tags that escaping no longer touches.
      expect(html).toContain("&lt;b style=&quot;color:#cf222e&quot;&gt;");
      expect(html).not.toContain('<b style="color:#cf222e">42</b>');
    });

    it("keeps the detail sections readable in monospace", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // The aligned call log / token tables are padEnd-aligned; a proportional
      // font would destroy the columns the alignment code exists to produce.
      expect(html).toMatch(/<pre[^>]*monospace/);
    });
  });

  /**
   * The four uniform lists render as real <table>s in the HTML part.
   *
   * These four were picked because each already HAS fixed columns — every row
   * carries the same fields, so a table is the shape the data was in all along,
   * not one imposed on it. The cache-hit breakdowns and health lines stay in the
   * <pre>: they are `key: value` prose, and forcing a grid on them would add
   * chrome without adding structure.
   *
   * The TEXT part is unchanged in every case. It is still the fallback and still
   * what a terminal client shows, so each test that asserts a table also asserts
   * the plain-text line survives — a table that REPLACED the text would silently
   * downgrade every plain-text reader.
   */
  describe("tabular lists", () => {
    it("renders Auto-Resolved as a table with one row per event", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          date: {
            autoResolved: [
              {
                title: "Pokémon RUN 30 Singapore Edition",
                source: "sportshub",
                time: "2026-11-06T16:00:00+00:00",
                ruleSaved: false,
              },
              {
                title: "SSO Chamber Series",
                source: "sistic",
                time: "2026-09-11T20:00:00+08:00",
                ruleSaved: true,
              },
            ],
            needsReview: [],
            rulesSaved: 1,
          },
        }),
      );

      const body = sentBody(mockFetch);
      const html = body.html as string;
      expect(html).toMatch(/<th[^>]*>Event<\/th>/);
      expect(html).toMatch(/<th[^>]*>Source<\/th>/);
      expect(html).toMatch(/<th[^>]*>Resolved to<\/th>/);
      expect(html).toContain("Pokémon RUN 30 Singapore Edition");
      expect(html).toContain("sportshub");
      // The text part must still carry the original prose line.
      expect(body.text).toMatch(
        /- "Pokémon RUN 30 Singapore Edition" \(sportshub\) -> 2026-11-06T16:00:00\+00:00 \[one-off\]/,
      );
    });

    it("renders the category reclassification table with old and new labels", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const body = sentBody(mockFetch);
      const html = body.html as string;
      expect(html).toMatch(/<th[^>]*>From<\/th>/);
      expect(html).toMatch(/<th[^>]*>To<\/th>/);
      expect(html).toContain("SSO Chamber Series: Divertissement");
      expect(body.text).toContain(
        '- "SSO Chamber Series: Divertissement" (sistic) [others] -> [music]',
      );
    });

    it("renders Calls by event as a table with right-aligned token counts", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          deepseek: {
            total_api_calls: 2,
            date_calls_by_source: {},
            price_calls_by_source: {},
            category_batches: 0,
            category_events: 0,
            total_tokens: { total: 3_417, prompt: 1_000, completion: 2_417 },
            calls: [
              {
                source: "sistic",
                title: "lite_layersoftime100",
                kind: "date",
                outcome: "resolved",
                usage: { total: 1_470, prompt: 587, completion: 883 },
              },
              {
                source: "category-batch",
                title: "5 events",
                kind: "category",
                outcome: "resolved",
                usage: { total: 1_947, prompt: 413, completion: 1_534 },
              },
            ],
          } as ScrapeDigest["deepseek"],
        }),
      );

      const html = sentBody(mockFetch).html as string;
      expect(html).toMatch(/<th[^>]*>Outcome<\/th>/);
      expect(html).toMatch(/<th[^>]*>Tokens<\/th>/);
      // Numbers right-align so magnitudes line up down the column. The Tokens
      // header and its cells both carry the alignment.
      expect(html).toMatch(/text-align:right[^"]*"[^>]*>Tokens<\/th>/);
      expect(html).toMatch(/<td style="[^"]*text-align:right[^"]*">[^<]*<b[^>]*>1,470<\/b>/);
      expect(html).toContain("lite_layersoftime100");
    });

    it("renders Tokens by source as a table including the TOTAL row", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          deepseek: {
            total_api_calls: 3,
            date_calls_by_source: {},
            price_calls_by_source: {},
            category_batches: 0,
            category_events: 0,
            total_tokens: { total: 19_795, prompt: 4_025, completion: 15_770 },
            token_usage_by_source: {
              "category-batch": {
                category: { calls: 2, total: 18_325, prompt: 3_438, completion: 14_887 },
              },
              sistic: { date: { calls: 1, total: 1_470, prompt: 587, completion: 883 } },
            },
          } as ScrapeDigest["deepseek"],
        }),
      );

      const html = sentBody(mockFetch).html as string;
      expect(html).toContain("19,795");
      expect(html).toMatch(/TOTAL/);
      // The in / out split stays visible — out ≫ in is the cost-blowup signal.
      expect(html).toContain("15,770");
    });

    it("escapes untrusted titles inside table cells", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          category: {
            fixed: [
              {
                title: "<img src=x onerror=alert(1)>",
                source: "onepa",
                oldCategory: ["others"],
                newCategory: ["family"],
              },
            ],
            rulesSaved: 0,
          },
        }),
      );

      const html = sentBody(mockFetch).html as string;
      // Table cells are a second injection surface; they must escape too.
      expect(html).not.toContain("<img src=x");
      expect(html).toContain("&lt;img src=x");
    });

    it("omits a table entirely when its list is empty", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
        }),
      );

      const html = sentBody(mockFetch).html as string;
      // An empty table with only a header row is noise, not structure.
      expect(html).not.toMatch(/<th[^>]*>Resolved to<\/th>/);
    });

    it("renders cache hits as a table with a saved-calls column", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const body = sentBody(mockFetch);
      const html = body.html as string;
      // The per-source breakdown was a "·"-joined run that got wider every time
      // a source was added — 10 sources on one line in the 2026-09-01 digest.
      expect(html).toMatch(/<th[^>]*>Cache hits \(saved\)<\/th>/);
      expect(html).toMatch(/<b style="color:#1a7f37">45<\/b>/);
      // Date and category caches share one table, told apart by a Cache column.
      expect(html).toMatch(/<th[^>]*>Cache<\/th>/);
      expect(body.text).toContain("Date cache hits (saved): 26");
    });

    it("splits the normalised-title sub-count into its own column", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          deepseek: {
            total_api_calls: 1,
            date_calls_by_source: {},
            price_calls_by_source: {},
            category_batches: 0,
            category_events: 0,
            category_cache_hits_by_source: { eventbrite: 36, meetup: 21 },
            category_cache_title_hits_by_source: { eventbrite: 4, meetup: 2 },
          } as ScrapeDigest["deepseek"],
        }),
      );

      const html = sentBody(mockFetch).html as string;
      // Reuse-by-similarity must stay visible: if title normalisation regressed
      // this column drops to zero while the total still looks fine.
      expect(html).toMatch(/<th[^>]*>via title<\/th>/);
    });

    it("renders per-source date and price call counts as a table", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          deepseek: {
            total_api_calls: 4,
            date_calls_by_source: { sistic: 3, onepa: 1 },
            price_calls_by_source: { nlb: 2 },
            category_batches: 0,
            category_events: 0,
          } as ScrapeDigest["deepseek"],
        }),
      );

      const html = sentBody(mockFetch).html as string;
      expect(html).toMatch(/<th[^>]*>Calls<\/th>/);
      // Date and price rows share one table, distinguished by a Kind column.
      expect(html).toMatch(/<th[^>]*>Kind<\/th>/);
      expect(html).toContain("sistic");
      expect(html).toContain("nlb");
    });

    it("renders rule-learning outcomes as a table with the verdict", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          deepseek: {
            total_api_calls: 2,
            date_calls_by_source: {},
            price_calls_by_source: {},
            category_batches: 0,
            category_events: 0,
            learn_outcomes: [
              { source: "sistic", title: "A", saved: true, pattern_name: "sistic-dmy" },
              { source: "onepa", title: "B", saved: false, reason: "failed-validation" },
            ],
          } as ScrapeDigest["deepseek"],
        }),
      );

      const html = sentBody(mockFetch).html as string;
      expect(html).toMatch(/<th[^>]*>Verdict<\/th>/);
      // A saved rule stops future spend; a rejection is the steady state for
      // one-off prose. They must not read alike.
      expect(html).toMatch(/<b style="color:#1a7f37">saved<\/b>/);
      expect(html).toMatch(/failed-validation/);
    });

    it("renders category batch contents as a table naming the batch", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          deepseek: {
            total_api_calls: 1,
            date_calls_by_source: {},
            price_calls_by_source: {},
            category_batches: 1,
            category_events: 2,
            calls: [
              {
                source: "category-batch",
                title: "2 events",
                kind: "category",
                outcome: "resolved",
                usage: { total: 500, prompt: 200, completion: 300 },
                batch_titles: ["AAASG", "The Nutcracker 2026"],
                batch_sources: ["nlb", "sistic"],
                batch_source_ids: ["5913768", "nutcracker1226"],
              },
            ],
          } as ScrapeDigest["deepseek"],
        }),
      );

      const html = sentBody(mockFetch).html as string;
      // The source_id is load-bearing: eventbrite republishes recurring promos
      // under a fresh id daily, so a repeated title alone cannot distinguish a
      // new event from the repeat-billing bug.
      expect(html).toMatch(/<th[^>]*>Source id<\/th>/);
      expect(html).toContain("nutcracker1226");
      expect(html).toMatch(/<th[^>]*>Batch<\/th>/);
    });

    /**
     * Each digest section is ONE self-contained block: its heading, then its
     * counters, then its tables.
     *
     * The first cut rendered all eight tables in a flat run and pushed every
     * counter into a single <pre> underneath, so "Auto-resolved: 3" sat several
     * screens away from the auto-resolved table it summarises, and the DeepSeek
     * spend totals were separated from the token tables they total. Grouping is
     * what makes the tables navigable rather than merely tidy.
     */
    describe("section grouping", () => {
      it("gives each section a heading in digest order", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        const order = ["Date / Time", "Category", "Price", "DeepSeek API"].map((h) =>
          html.indexOf(`>${h}<`),
        );
        // Present…
        expect(order.every((i) => i > -1)).toBe(true);
        // …and in the same order as the text digest.
        expect(order).toEqual([...order].sort((a, b) => a - b));
      });

      it("puts a section's counters directly above its own tables", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        const dateHead = html.indexOf(">Date / Time<");
        const dateCounters = html.indexOf("Auto-resolved");
        const dateTable = html.indexOf("Date / Time — auto-resolved");
        const catHead = html.indexOf(">Category<");
        // heading → counters → table, all before the NEXT section starts.
        expect(dateHead).toBeLessThan(dateCounters);
        expect(dateCounters).toBeLessThan(dateTable);
        expect(dateTable).toBeLessThan(catHead);
      });

      it("keeps DeepSeek spend totals with the DeepSeek tables", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        const dsHead = html.indexOf(">DeepSeek API<");
        const totalTokens = html.indexOf("Total tokens");
        const cacheTable = html.indexOf("cache hits (calls avoided)");
        expect(dsHead).toBeLessThan(totalTokens);
        expect(totalTokens).toBeLessThan(cacheTable);
      });

      it("puts health above every data section", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(
          makeDigest({
            health: {
              failedSources: [],
              zeroFoundSources: [],
              occurrenceFallbackHits: 0,
              fetchFailures: [{ source: "esplanade", status: 404, count: 10 }],
            },
          }),
        );

        const html = sentBody(mockFetch).html as string;
        // A failed / silently-empty source outranks autofix accounting — the
        // ordering the text digest has had since the 2026-08-24 post-mortem.
        expect(html.indexOf("Scraper Health")).toBeLessThan(html.indexOf(">Date / Time<"));
      });

      it("omits a section entirely when it has neither counters nor rows", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest({ deepseek: undefined }));

        const html = sentBody(mockFetch).html as string;
        // No DeepSeek work happened, so the section is absent rather than an
        // empty shell of zeroes.
        expect(html).not.toContain(">DeepSeek API<");
      });

      it("marks a section with a tinted title bar and no wrapper", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        // Two treatments were tried and rejected: a 3px coloured left rule on an
        // indented wrapper (read as decoration, and marks a start but never an
        // end), and a full bordered card (too much chrome around content that is
        // already all bordered tables and panels). What survives is the part that
        // was doing the work — the heading on its own pale tinted bar in the
        // section's hue. The tables below it carry their own borders, so the
        // grouping reads from the coloured bar alone.
        expect(html).not.toMatch(/padding-left:\d+px;border-left:3px solid/);
        expect(html).not.toMatch(/border:1px solid #d1d9e0;border-radius:8px/);
        // The bar itself: pale ground in the section hue, no border on any side —
        // a rule here would be the rejected device again, only shorter.
        expect(html).toMatch(/<div style="background:#f5f1fe;border-radius[^"]*"><h2/);
        expect(html).not.toMatch(/background:#f5f1fe;[^"]*border-left/);
      });

      it("keeps a section's contents flush, not indented under the bar", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        // With the wrapper gone, the counters and tables sit at the same left
        // edge as the tiles and the title bar — one column, no nested inset.
        const barEnd = html.indexOf("</h2>");
        const afterBar = html.slice(barEnd, barEnd + 400);
        expect(afterBar).not.toMatch(/padding:16px/);
      });

      it("scales section headings above the table titles beneath them", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        // The old scale inverted the hierarchy: section headings were 15px while
        // the subject line above them was 16px, and only 2px separated them from
        // the 13px table titles they parent. A section heading must clearly
        // outrank its own contents.
        // Anchored to <h2> specifically — an unanchored /font:700 (\d+)px/ matched
        // the <h1> subject line first and read 17.
        const sectionSize = Number(/<h2 style="font:700 (\d+)px/.exec(html)![1]);
        const tableTitleSize = Number(/<h3 style="font:600 (\d+)px/.exec(html)![1]);
        expect(sectionSize).toBeGreaterThanOrEqual(19);
        // And still sit below the tile figures, which are the page's loudest text.
        expect(sectionSize).toBeLessThan(24);
        // The parent must clearly outrank the titles it holds.
        expect(sectionSize).toBeGreaterThan(tableTitleSize * 1.4);
      });

      it("uses semantic heading elements", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        // The guidelines call for a real <h1>–<h6> hierarchy; the digest had zero
        // heading elements, so assistive tech could not navigate by section.
        expect(html).toMatch(/<h1[^>]*>/);
        expect(html).toMatch(/<h2[^>]*>/);
        expect(html).toMatch(/<h3[^>]*>/);
      });

      it("balances heading wrapping", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        // text-wrap:balance prevents a one-word widow on the subject line, which
        // is the longest heading and the most likely to wrap on mobile.
        expect(html).toMatch(/text-wrap:balance/);
      });

      /**
       * Findings from the Web Interface Guidelines review of the rendered email.
       *
       * Email clients strip <style> and run no JS, so most of that checklist
       * (focus states, motion, forms) does not apply. What DOES apply is the
       * semantic and document-level half, and the review found four real gaps.
       */
      it("marks data tables as data, not presentation", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        // The worst of the findings: every table carried role="presentation",
        // which tells a screen reader to ignore the table semantics — so all the
        // <th> headers announced as nothing. Correct for the tile LAYOUT table,
        // wrong for the data tables. A blind operator got an unlabelled stream of
        // numbers.
        const dataTables = [...html.matchAll(/<table([^>]*)>/g)].filter((m) =>
          // The tile table is the one with separate borders; data tables collapse.
          m[1].includes("border-collapse:collapse"),
        );
        expect(dataTables.length).toBeGreaterThan(0);
        for (const t of dataTables) expect(t[1]).not.toContain('role="presentation"');
      });

      it("scopes every column header to its column", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        // Without scope, a screen reader cannot associate a cell with its header,
        // so "sportshub" is read with no hint that it is the Source.
        // `<th\s` not `<th`, or the pattern also matches <thead>.
        const ths = [...html.matchAll(/<th(\s[^>]*)>/g)];
        expect(ths.length).toBeGreaterThan(0);
        for (const th of ths) expect(th[1]).toContain('scope="col"');
      });

      it("declares the document language", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        // Without it a screen reader guesses the voice; this digest mixes English
        // with CJK and Tamil event titles, so the guess is wrong either way.
        expect(html).toMatch(/<html lang="en">/);
      });

      it("sets color-scheme so clients do not force-invert the palette", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        // The palette is deliberately light-only. Declaring the scheme stops a
        // dark-mode client from auto-inverting some panels and not others, which
        // is what breaks a half-inverted table.
        expect(html).toMatch(/<meta name="color-scheme" content="light only">/);
      });

      it("still carries every section in the text part", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
        await sendScrapeDigest(makeDigest());

        const text = sentBody(mockFetch).text as string;
        // Regrouping is an HTML-only concern; the text digest is untouched.
        expect(text).toContain("──── Date / Time ────");
        expect(text).toContain("──── Category ────");
        expect(text).toContain("──── DeepSeek API ────");
      });
    });

    it("keeps the scalar counters and health lines in the pre", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(
        makeDigest({
          health: {
            failedSources: [],
            zeroFoundSources: [],
            occurrenceFallbackHits: 0,
            fetchFailures: [{ source: "esplanade", status: 404, count: 10 }],
            expectedEmptySources: ["activesg"],
          },
        }),
      );

      const html = sentBody(mockFetch).html as string;
      // Every <pre> joined: sections each have their own now, so the prose is
      // spread across several blocks rather than one.
      const pre = [...html.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/g)].map((m) => m[1]).join("\n");
      // Single-value counters are not rows — a one-cell table is chrome. These
      // stay as prose so "is a table" keeps meaning "has columns".
      expect(pre).toMatch(/Total API calls:/);
      expect(pre).toMatch(/Auto-resolved:/);
      // Health is prose of varying shape per warning type, not a uniform grid.
      expect(pre).toMatch(/Scraper Health/);
      expect(pre).toMatch(/Dead upstream links/);
    });

    it("does not repeat a tabulated block inside the pre", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/digest/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // Every <pre> joined: sections each have their own now, so the prose is
      // spread across several blocks rather than one.
      const pre = [...html.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/g)].map((m) => m[1]).join("\n");
      // Every promoted block must be gone from the <pre>: rendering the same
      // rows twice in one email is worse than either form alone.
      expect(pre).not.toMatch(/Auto-Resolved:/);
      expect(pre).not.toMatch(/Calls by event/);
      expect(pre).not.toMatch(/Tokens by source/);
      expect(pre).not.toMatch(/cache hits \(saved\)/);
      expect(pre).not.toMatch(/by source:/);
    });
  });
});
