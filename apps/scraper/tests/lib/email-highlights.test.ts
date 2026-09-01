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
import type { ScrapeDigest } from "../../src/lib/email.js";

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
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(makeDigest());

      const text = sentBody(mockFetch).text as string;
      expect(text).toContain("AT A GLANCE");
      // Must sit above the first detail section, or it is not a summary.
      expect(text.indexOf("AT A GLANCE")).toBeLessThan(text.indexOf("──── Date / Time ────"));
    });

    it("shows volume totals with thousands separators", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(makeDigest());

      const text = sentBody(mockFetch).text as string;
      // 1674 unseparated is the figure that got lost in the old header.
      expect(text).toMatch(/1,674 events processed/);
      expect(text).toMatch(/Date:.*1 auto-resolved/);
      expect(text).toMatch(/Category:.*1 reclassified/);
    });

    it("shows DeepSeek spend and the cache hits that avoided spend", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(makeDigest());

      const text = sentBody(mockFetch).text as string;
      // 10+9+7 date + 45+37+21 category = 129 calls not made.
      expect(text).toMatch(/DeepSeek:.*4 calls/);
      expect(text).toMatch(/35,384 tok/);
      expect(text).toMatch(/129 cache hits saved/);
    });

    it("surfaces a health alert in the summary, not only 100 lines down", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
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
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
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
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(makeDigest());

      const body = sentBody(mockFetch);
      // Both parts, so a text-only client keeps the format it has today.
      expect(typeof body.text).toBe("string");
      expect(typeof body.html).toBe("string");
      expect(body.html).toMatch(/^<!doctype html>/i);
    });

    it("declares utf-8 so the ⚠️ / ▸ / ──── glyphs are not mojibake", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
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
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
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
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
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
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(makeDigest());

      const body = sentBody(mockFetch);
      // The tiles ARE the summary in the HTML part; the text block underneath
      // said the same thing twice. The text part must still keep it.
      expect(body.html).not.toContain("AT A GLANCE");
      expect(body.text).toContain("AT A GLANCE");
    });

    it("bolds section headers so the body is scannable", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // The ──── rules were the only structure in a flat gray wall of text.
      expect(html).toMatch(/<b[^>]*>──── Date \/ Time ────<\/b>/);
    });

    it("emphasises counts and token figures inside the detail body", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // "Auto-resolved: 1" — the number carries the meaning, not the label.
      expect(html).toMatch(/Auto-resolved:\s*<b[^>]*>1<\/b>/);
      // Token counts are the spend signal the operator asked to prioritise.
      expect(html).toMatch(/<b[^>]*>35,384<\/b>/);
    });

    it("greys out zero counts so only non-zero rows draw the eye", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // "Needs review:  0" is the healthy steady state. Bolding it in the same
      // weight as a real 12 would train the reader to ignore both.
      expect(html).toMatch(/Needs review:\s*<span style="color:#8c959f">0<\/span>/);
    });

    it("colours a needs-review count red when it is non-zero", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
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
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // "(sportshub)" / "(sistic)" — scanning for one repeated source is how a
      // single broken scraper gets spotted in a 150-line log.
      expect(html).toMatch(/<span style="color:#0969da">\(sportshub\)<\/span>/);
    });

    it("marks ⚠️ / ⛔ alert lines in the health section", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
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
      // The ACTION REQUIRED line must not render at body weight — it is the one
      // line the 2026-08-24 post-mortem was about.
      expect(html).toMatch(/<b style="color:#cf222e">.*ACTION REQUIRED[^<]*<\/b>/);
    });

    it("highlights the cache-hit COUNT, not the literal word '(saved)'", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // Caught in-browser: the generic `(source)` rule matched "(saved)" in
      // "Date cache hits (saved): 26", colouring the word blue as if it were a
      // scraper and leaving the number — the actual signal — unhighlighted.
      expect(html).not.toContain('<span style="color:#0969da">(saved)</span>');
      expect(html).toMatch(/cache hits \(saved\):\s*<b style="color:#1a7f37">26<\/b>/);
    });

    it("keeps padEnd-aligned columns intact despite bold numbers", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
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
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // Each section gets its own hue rather than all-black bold, so scrolling
      // to "the money section" is a colour jump, not a read.
      expect(html).toMatch(/<b style="color:#8250df">──── Date \/ Time ────<\/b>/);
      expect(html).toMatch(/<b style="color:#bf3989">──── Category ────<\/b>/);
      expect(html).toMatch(/<b style="color:#0f7c81">──── DeepSeek API ────<\/b>/);
    });

    it("colours the category transition so old and new are told apart", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // "[others] -> [music]": the NEW label is the decision worth reading; the
      // old one is context. Same weight for both made the line a wall.
      expect(html).toMatch(/<span style="color:#8c959f">\[others\]<\/span>/);
      expect(html).toMatch(/<b style="color:#bf3989">\[music\]<\/b>/);
    });

    it("colours resolved timestamps so a wrong year is visible", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // A mis-parsed date is the single most common data defect in this project;
      // the resolved timestamp is what an operator eyeballs for it.
      expect(html).toMatch(/<b style="color:#8250df">2026-09-20T16:00:00\+00:00<\/b>/);
    });

    it("colours call outcomes green or red by result", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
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

    it("dims [one-off] and highlights [rule saved]", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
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

      const html = sentBody(mockFetch).html as string;
      // A learned rule stops future DeepSeek spend — that is the good outcome
      // and should read as such; [one-off] is the unremarkable default.
      expect(html).toMatch(/<b style="color:#1a7f37">\[rule saved\]<\/b>/);
      expect(html).toMatch(/<span style="color:#8c959f">\[one-off\]<\/span>/);
    });

    it("keeps quoted event titles legible against the coloured metadata", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // The title is the thing being talked about; it should not be the only
      // uncoloured token on a line full of colour.
      expect(html).toMatch(
        /<span style="color:#1f2328">&quot;SSO Chamber Series: Divertissement&quot;<\/span>/,
      );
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
        const { sendScrapeDigest } = await import("../../src/lib/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        expect(html).toContain(
          '<b style="color:#0f7c81">Total tokens</b>: <b style="color:#0f7c81">35,384</b>',
        );
      });

      it("colours the in / out breakdown, not just the total", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        // out ≫ in is the signature of the rule-generation cost blowup that
        // commit ec034b1d was about, so the split must be readable at a glance.
        expect(html).toMatch(/in <b style="color:#0f7c81">8,268<\/b>/);
        expect(html).toMatch(/out <b style="color:#0f7c81">27,116<\/b>/);
      });

      it("colours per-call 'N tok' figures in the call log", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/email.js");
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

        const html = sentBody(mockFetch).html as string;
        expect(html).toMatch(/<b style="color:#0f7c81">12,306<\/b> tok/);
      });

      it("colours the TOTAL row of the per-source token table", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/email.js");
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

        const html = sentBody(mockFetch).html as string;
        expect(html).toMatch(/<b style="color:#0f7c81">TOTAL<\/b>/);
        // The per-source row's own total must also carry the amber.
        expect(html).toMatch(/category\s+4 calls\s+<b style="color:#0f7c81">35,384<\/b>/);
      });

      it("renders an unknown cost as '?' without inventing a number", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/email.js");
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

        const html = sentBody(mockFetch).html as string;
        // A provider that omitted `usage` must not read as a free call, and "?"
        // must not be bolded as though it were a figure.
        expect(html).toContain("? tok");
        expect(html).not.toMatch(/<b[^>]*>\?<\/b>/);
      });

      it("uses a hue distinct from the health warning", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/email.js");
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
        expect(html).toMatch(/<b style="color:#0f7c81">──── DeepSeek API ────<\/b>/);
        // Spend must never reuse the warning hue again.
        expect(html).not.toMatch(/<b style="color:#9a6700">[\d,]+<\/b> tok/);
      });

      it("leaves non-token numbers alone", async () => {
        const mockFetch = mockSend();
        const { sendScrapeDigest } = await import("../../src/lib/email.js");
        await sendScrapeDigest(makeDigest());

        const html = sentBody(mockFetch).html as string;
        // The amber is the SPEND colour. A cache-hit count is a saving, not a
        // cost, and stays green — otherwise the one hue stops meaning "money".
        expect(html).toMatch(/cache hits \(saved\):\s*<b style="color:#1a7f37">26<\/b>/);
      });
    });

    it("keeps a title containing a quote character in ONE span", async () => {
      const mockFetch = mockSend();
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(
        makeDigest({
          category: {
            fixed: [
              {
                title: 'The "Best" Show',
                source: "sistic",
                oldCategory: ["others"],
                newCategory: ["music"],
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
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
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
      const { sendScrapeDigest } = await import("../../src/lib/email.js");
      await sendScrapeDigest(makeDigest());

      const html = sentBody(mockFetch).html as string;
      // The aligned call log / token tables are padEnd-aligned; a proportional
      // font would destroy the columns the alignment code exists to produce.
      expect(html).toMatch(/<pre[^>]*monospace/);
    });
  });
});
