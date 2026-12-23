/**
 * The HTML part of the digest email. Takes the report as it is: every row and
 * every verdict comes from `report.ts` and `health-summary.ts`, and the prose
 * from the same section lines the text part prints (`render-text.ts`).
 */
import { fromISO, SGT } from "../dates/sgt-time.js";
import type { DeepSeekTokenUsage, LearnOutcome } from "../deepseek/deepseek-stats.js";
import type { HealthReport } from "./health-summary.js";
import {
  categorySection,
  dateSection,
  deepSeekSection,
  fmtNum,
  healthText,
  priceSection,
  saveFailuresSection,
  type TextBlock,
  type TextSection,
} from "./render-text.js";
import type {
  AutoResolvedItem,
  CacheHitRow,
  CallCountRow,
  CategoryFixItem,
  DeepSeekReport,
  DigestCall,
  DigestReport,
  NeedsReviewItem,
} from "./report.js";
import { renderUpcomingReleases, UPCOMING_RELEASES_HEADING } from "./upcoming-releases.js";

/** HTML-escape untrusted text (scraped titles, upstream error strings). */
function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

/**
 * Palette shared by the tiles and the body highlighter.
 *
 * GitHub's light-theme accents, chosen because they are already tuned to sit on
 * a near-white ground at small sizes and to stay distinguishable for the common
 * red/green colour-vision deficiencies — the section hues (purple / pink / blue)
 * differ in lightness as well as hue, so they do not rely on hue alone. Every
 * pairing is also carried by weight or position, never colour on its own:
 * `[one-off]` vs `[rule saved]` differ in boldness, a zero counter is dimmed as
 * well as grey. A client that strips colour still yields a readable digest.
 */
const C = {
  alert: "#cf222e",
  warn: "#9a6700",
  source: "#0969da",
  ok: "#1a7f37",
  muted: "#8c959f",
  text: "#1f2328",
  /** Date/time domain — resolved timestamps and the Date section header. */
  date: "#8250df",
  /** Category domain — the new label a batch decided on, and its header. */
  category: "#bf3989",
  /**
   * Spend — every token figure and the DeepSeek section header.
   *
   * Its OWN hue rather than reusing `warn`. Amber was doing double duty for
   * "a source needs attention" and "this is what the run cost", which are
   * unrelated facts that happened to sit two lines apart in the digest; a reader
   * scanning for one kept landing on the other. Teal also stays clear of
   * `source` blue and `date` purple, so the DeepSeek block cannot be mistaken
   * for a per-event line.
   */
  spend: "#0f7c81",
};

/**
 * The HTML alternative part.
 *
 * Design constraints, all imposed by mail clients rather than taste:
 *   - INLINE styles only. Gmail strips `<style>` blocks in several contexts,
 *     which would leave a bare unstyled dump.
 *   - Tables, not flexbox, for the tile row — Outlook's Word engine ignores
 *     modern layout.
 *   - Counters, the health block and the price list stay prose inside `<pre>`
 *     with a monospace stack: a one-cell table is chrome, and health prose
 *     varies in shape per warning type. Every uniform list is a table below the
 *     counters of its own section.
 *   - No dark-mode media query: support is inconsistent and a half-applied one
 *     inverts some panels and not others. Explicit light colours read correctly
 *     in both, since clients that force-invert do so wholesale.
 *
 * AT A GLANCE is left out: the tiles already say it, and they need no second
 * copy below them.
 */
export function renderHtml(r: DigestReport, subject: string, now: Date): string {
  const releases = renderUpcomingReleases(r.releases, now);
  const rows = [
    banner(r.health),
    tiles(r),
    pre(`Total processed: ${r.totalProcessed}`),
    // The health block has no title bar; it keeps its own emphasis inside the <pre>.
    r.health ? pre(proseOf([{ lines: [healthText(r.health)] }])) : "",
    releases ? titleBar(UPCOMING_RELEASES_HEADING, HUES.other) + releases : "",
    section(dateSection(r.date), HUES.date, dateTables(r.date)),
    categoryHtml(r.category),
    section(priceSection(r.price), HUES.price),
    r.deepseek
      ? section(deepSeekSection(r.deepseek), HUES.deepseek, deepSeekTables(r.deepseek))
      : "",
    r.ruleSaveFailures.length > 0
      ? section(saveFailuresSection(r.ruleSaveFailures), HUES.other)
      : "",
  ];

  return (
    // The charset meta is REQUIRED, not boilerplate: the digest is full of
    // non-ASCII (⚠️ ⛔ ➖ ▸, the ──── section rules, and event titles with CJK or
    // curly quotes). Without it a client defaults to Latin-1 and every one of
    // those renders as mojibake — verified in a browser before this line existed.
    // `lang` so a screen reader picks the right voice rather than guessing — this
    // digest mixes English prose with CJK and Tamil event titles.
    //
    // `color-scheme: light only` because the palette is deliberately light: it
    // stops a dark-mode client auto-inverting some panels and not others, which
    // is exactly what produces a half-inverted table. Both found by the Web
    // Interface Guidelines review.
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="color-scheme" content="light only">` +
    `<meta name="theme-color" content="#ffffff">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"></head>` +
    `<body style="margin:0;padding:16px;background:#ffffff">` +
    `<div style="max-width:760px;margin:0 auto">` +
    // <h1> — the document's one top-level heading, so the <h2> section cards
    // hang off something. `balance` keeps the long subject from leaving a
    // one-word widow when it wraps on a phone.
    `<h1 style="font:700 17px/1.35 -apple-system,Segoe UI,sans-serif;color:#1f2328;` +
    `letter-spacing:-.01em;margin:0 0 16px;text-wrap:balance">${esc(subject)}</h1>` +
    rows.join("") +
    `</div></body></html>`
  );
}

// ── The top of the page ───────────────────────────────────────────────────

/** The health headline, in the colour of its urgency. */
function banner(health: HealthReport | null): string {
  if (!health?.headline) return "";
  const { headline, escalated } = health;
  const accent = escalated ? C.alert : C.warn;
  const bg = escalated ? "#fff1f0" : "#fff8e5";
  return (
    `<div style="background:${bg};border-left:3px solid ${accent};border-radius:4px;` +
    `padding:10px 12px;margin:0 0 14px;font:14px/1.45 -apple-system,Segoe UI,sans-serif;color:#1f2328">` +
    `<strong>${escalated ? "⛔ Action required" : "⚠️ Health"}</strong> — ` +
    `${esc(headline)}</div>`
  );
}

/** Volume and spend — the two the operator asked to see first. */
function tiles({ totalProcessed, date, category, deepseek: d }: DigestReport): string {
  const tile = (label: string, value: string, note: string, accent: string) =>
    `<td style="padding:0 6px 0 0;vertical-align:top;width:33%">` +
    `<div style="background:#f6f8fa;border-left:3px solid ${accent};border-radius:4px;padding:10px 12px">` +
    `<div style="font:11px/1.3 -apple-system,Segoe UI,sans-serif;color:#57606a;` +
    `text-transform:uppercase;letter-spacing:.4px">${esc(label)}</div>` +
    `<div style="font:600 24px/1.25 -apple-system,Segoe UI,sans-serif;color:#1f2328;` +
    `margin-top:2px">${esc(value)}</div>` +
    `<div style="font:12px/1.4 -apple-system,Segoe UI,sans-serif;color:#57606a">${esc(note)}</div>` +
    `</div></td>`;

  const cells = [
    tile(
      "Events processed",
      fmtNum(totalProcessed),
      `${date.autoResolved.length} dated · ${category.fixed.length} recategorised`,
      C.ok,
    ),
    ...(d
      ? [
          tile(
            "DeepSeek tokens",
            fmtNum(d.tokens?.total ?? 0),
            `${d.totalCalls} call${d.totalCalls === 1 ? "" : "s"} billed`,
            C.spend,
          ),
          tile("Calls avoided", fmtNum(d.cacheHitsSaved), "served from cache", C.source),
        ]
      : [tile("DeepSeek tokens", "0", "no calls this run", C.muted)]),
  ];
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" ` +
    `style="width:100%;border-collapse:separate;margin:0 0 16px"><tr>${cells.join("")}</tr></table>`
  );
}

// ── A section: title bar, prose, tables ───────────────────────────────────

/**
 * Each section's hue, plus a pre-mixed pale tint for its title bar.
 *
 * Solid tints, NOT 8-digit hex alpha (`#8250df0f`): Outlook's Word engine
 * drops the alpha channel and renders the colour at full strength, which
 * would put white-on-purple-tinted text on a saturated purple bar. These are
 * the same hues composited on white at ~6%, computed once here.
 */
const HUES = {
  date: { hue: C.date, tint: "#f5f1fe" },
  category: { hue: C.category, tint: "#fdf0f6" },
  deepseek: { hue: C.spend, tint: "#eef7f7" },
  price: { hue: C.ok, tint: "#eff7f1" },
  other: { hue: C.text, tint: "#f6f8fa" },
};
type Hue = (typeof HUES)[keyof typeof HUES];

const section = ({ heading, blocks }: TextSection, hue: Hue, tables = "") =>
  titleBar(heading, hue) + pre(proseOf(blocks)) + tables;

/** The reclassified events have no heading in the text, so the prose drops their rows one by one. */
function categoryHtml(category: DigestReport["category"]): string {
  const { heading, blocks } = categorySection(category);
  const prose = proseOf(blocks)
    .split("\n")
    .filter((line) => !line.startsWith('- "'))
    .join("\n");
  return titleBar(heading, HUES.category) + pre(prose) + categoryTable(category.fixed);
}

/**
 * A TINTED TITLE BAR, no wrapper. Two heavier treatments were tried and
 * rejected: a 3px coloured left rule on an indented wrapper (read as
 * decoration, and marks where a section starts but never where it ends),
 * then a full bordered card (too much chrome — the contents are already
 * nothing but bordered tables and panels, so the card boxed a box).
 *
 * What survives is the part that was actually doing the work: the heading
 * on its own pale bar in the section's hue. The bar spans the full column
 * width, so it reads as a divider between sections rather than an ornament
 * on one, and the bordered tables beneath supply their own edges. Contents
 * sit flush at the same left edge as the tiles — one column, no inset.
 *
 * Spacing carries the rest of the grouping: 32px above each title bar versus
 * 20px between a section's own table titles, so the between-section break
 * still dominates the within-section rhythm even where colour is stripped.
 */
function titleBar(heading: string, { hue, tint }: Hue): string {
  return (
    `<div style="background:${tint};border-radius:4px;` +
    `padding:11px 14px;margin:32px 0 14px">` +
    // 20px/700 with tight tracking: the old 15px sat BELOW the 16px subject
    // line and only 2px above the 13px table titles it parents, which
    // inverted the hierarchy. <h2> gives assistive tech real section
    // navigation; margin is zeroed since the bar supplies the spacing.
    `<h2 style="font:700 20px/1.25 -apple-system,Segoe UI,sans-serif;` +
    `letter-spacing:-.01em;color:${hue};margin:0;text-wrap:balance">` +
    `${esc(heading)}</h2></div>`
  );
}

function pre(prose: string): string {
  return (
    // `font-variant-numeric:tabular-nums` keeps the padEnd-aligned columns
    // intact: in most monospace stacks the BOLD face is not metric-compatible
    // with the regular one, so emphasising a number mid-table shifted every
    // column after it. Tabular figures pin digit advance width across weights.
    `<pre style="font:12px/1.5 ${MONO};font-variant-numeric:tabular-nums;` +
    `color:#1f2328;background:#f6f8fa;` +
    `border:1px solid #d1d9e0;border-radius:4px;padding:12px 14px;` +
    `white-space:pre-wrap;word-break:break-word;overflow-x:auto;margin:0">` +
    // esc() FIRST, then highlight — see highlightBody's doc comment.
    highlightBody(esc(prose.trim())) +
    `</pre>`
  );
}

/** Text inside a value that reads like the first line of a tabled block. */
const LIST_HEADING =
  /^(Auto-Resolved:|Needs Manual Review:|Calls by event \(|Tokens by source:|Rule learning:|Events in category batches \(|(Date|Category) cache hits \(saved\):| {2}of which via normalised title:|Date \(\d+ calls?.*\) by source:$|Price \(\d+ calls?\) by source:$)/;

/**
 * What a section prints as text next to its tables: its blocks without the
 * tabled ones, since rendering a list twice in one email is worse than either
 * form alone. The counters stay: "Auto-resolved: 3" summarises its table.
 *
 * The rest is for a value that holds a line break (a raw date text, a database
 * error). It ends its list early, so the rest of the value and the rows after
 * it are printed here a second time, and a line of it that reads like a list
 * heading hides what follows. Both are defects of the email as it was, kept
 * because #157 changes no output. A fix is `blocks.filter((b) => !b.tabled)`.
 */
function proseOf(blocks: TextBlock[]): string {
  const prose: string[] = [];
  let inList = false;
  const read = (line: string, opensList = false) => {
    if (opensList) inList = true;
    else if (inList && line.trim() === "") inList = false;
    else if (!inList || !/^(- | {2})/.test(line)) {
      inList = false;
      prose.push(line);
    }
  };
  blocks.forEach(({ lines, tabled }, b) => {
    if (b > 0) read("");
    const printed = lines.join("\n").split("\n");
    printed.forEach((line, i) => read(line, i === 0 ? tabled : LIST_HEADING.test(line)));
  });
  return prose.join("\n");
}

/**
 * Syntax-highlight the ALREADY-ESCAPED digest body.
 *
 * ORDER IS A SECURITY PROPERTY: this runs on `esc()` output, never before it.
 * Escaping first means a scraped event title reading
 * `<b style="color:#cf222e">42</b>` has already become inert `&lt;b …`, so the
 * only real tags in the result are the ones added here. Highlighting first and
 * escaping after would destroy those tags; highlighting raw text and skipping
 * the escape would make every event title an injection vector. A test pins the
 * order by feeding a title shaped like this function's own output.
 *
 * What gets emphasis, and why only these:
 *   - section rules (────) — the only structural landmarks in a ~150-line body
 *   - the NUMBER in `Label: N` — the label is constant, the count is the news
 *   - token figures — the spend signal, prioritised by the operator
 *   - `(source)` — scanning for one repeated source is how a single broken
 *     scraper is spotted; this is what the 2026-08-24 silent breaks needed
 *   - ⚠️ / ⛔ / FAILED / ACTION REQUIRED lines — the whole point of the digest
 *
 * ZERO is deliberately greyed rather than bolded. `Needs review: 0` is the
 * healthy steady state; rendering it at the same weight as a real 12 is exactly
 * how a line stops being read. Same reasoning as the sparse markers in the text
 * summary — emphasis only means something while it stays scarce.
 *
 * Operates line-by-line: a line already claimed as an alert is not re-processed,
 * so nested replacements can't produce tags inside tag attributes.
 */
function highlightBody(escaped: string): string {
  const num = (n: string) =>
    n === "0" ? `<span style="color:${C.muted}">0</span>` : `<b>${n}</b>`;

  return escaped
    .split("\n")
    .map((line) => {
      // Section rules — each block gets the hue of its own domain, so finding
      // "the spend section" while scrolling is a colour jump rather than a read.
      // Colour is redundant here, never load-bearing: the header text still
      // names the section.
      if (/^────.*────$/.test(line)) {
        const hue = /Date/.test(line)
          ? C.date
          : /Category/.test(line)
            ? C.category
            : /DeepSeek/.test(line)
              ? C.spend
              : /Price/.test(line)
                ? C.ok
                : C.text;
        return `<b style="color:${hue}">${line}</b>`;
      }
      // The report banner and the ═/AT A GLANCE header lines.
      if (/^={4,}$/.test(line) || /^SG Today Scraper Report$/.test(line)) {
        return `<b>${line}</b>`;
      }

      // Alert lines: claimed whole, so the number/source passes below cannot
      // inject markup into the style attribute this adds.
      if (/ACTION REQUIRED|FAILED \(threw\)|^⛔/.test(line)) {
        return `<b style="color:${C.alert}">${line}</b>`;
      }
      // The health summary's calm tiers, and the heading its evidence sits
      // under — green so "nothing to do" reads as settled at a glance.
      if (line.startsWith("✅")) {
        return `<b style="color:${C.ok}">${line}</b>`;
      }
      if (line.startsWith("Details (the evidence")) {
        return `<b>${line}</b>`;
      }
      if (
        /^⚠️|Scraper Health|Fetch failures|Parser structure changed|Database step failed|Listing truncated|Learned date rules that threw/.test(
          line,
        )
      ) {
        return `<b style="color:${C.warn}">${line}</b>`;
      }

      let out = line;

      // Quoted event titles FIRST. They are the one span that may contain
      // arbitrary upstream text — digits, "(brackets)", the word "resolved" — so
      // colouring them up front stops the later rules from matching inside a
      // title and gives the line's subject a colour of its own.
      //
      // Anchored to the digest's OWN quoting, not to any pair of quotes: every
      // renderer emits a title as `"…"` either after `- ` or at line start. A
      // scraped title may itself contain a quote character (which escapes to
      // `&quot;`), and pairing on quotes alone then split one title into two
      // mis-coloured spans — a test feeds exactly such a title. Matching to the
      // LAST `&quot;` on the line keeps the whole title in one span.
      out = out.replace(
        /^(\s*-?\s*)&quot;(.*)&quot;/,
        (_m, lead: string, t: string) =>
          `${lead}<span style="color:${C.text}">&quot;${t}&quot;</span>`,
      );

      // Category transitions: `[others] -> [music]`. The NEW label is the
      // decision worth reading; the old one is context, so it dims.
      out = out.replace(
        /\[([a-z, ]+)\](\s*-&gt;\s*)\[([a-z, ]+)\]/g,
        (_m, oldC: string, arrow: string, newC: string) =>
          `<span style="color:${C.muted}">[${oldC}]</span>${arrow}` +
          `<b style="color:${C.category}">[${newC}]</b>`,
      );

      // Resolved timestamps. A mis-parsed date is this project's most common
      // data defect and this is the field an operator eyeballs for it.
      out = out.replace(
        /\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:[+-]\d{2}:\d{2}|Z)?)/g,
        (_m, ts: string) => `<b style="color:${C.date}">${ts}</b>`,
      );

      // Per-call outcome verdicts.
      out = out.replace(
        /→ (resolved|saved|applied)\b/g,
        (_m, w: string) => `→ <b style="color:${C.ok}">${w}</b>`,
      );
      out = out.replace(
        /→ (failed|rejected|error|no-rule|unresolved)\b/g,
        (_m, w: string) => `→ <b style="color:${C.alert}">${w}</b>`,
      );

      // `[rule saved]` is the outcome that stops future spend on this format;
      // `[one-off]` is the unremarkable default and dims.
      out = out.replace(/\[rule saved\]/g, `<b style="color:${C.ok}">[rule saved]</b>`);
      out = out.replace(/\[one-off\]/g, `<span style="color:${C.muted}">[one-off]</span>`);

      // `Needs review:  3` → red when non-zero, grey when 0. Its own rule
      // because it is the only counter that means "a human must act".
      out = out.replace(
        /^(Needs review:\s*)(\d+)$/,
        (_m, label: string, n: string) =>
          label +
          (n === "0"
            ? `<span style="color:${C.muted}">0</span>`
            : `<b style="color:${C.alert}">${n}</b>`),
      );

      // Remaining `Label: N` counters (Auto-resolved, Rules saved, Events
      // reclassified, Total processed, Batches, …). Anchored to line start so a
      // colon inside an event title is never matched.
      // `Total tokens:` is deliberately NOT matched here — it is spend, and the
      // token block below owns it. Without this guard the generic rule claimed
      // the figure first and rendered the run's total cost as an ordinary
      // black-bold counter while its label went amber.
      out = out.replace(/^([A-Z][A-Za-z/ .-]*:\s*)(\d[\d,]*)\b/, (m, label: string, n: string) =>
        m.startsWith("Total tokens:") ? m : label + num(n),
      );

      // TOKEN FIGURES — amber throughout, because spend is one of the two axes
      // the operator prioritised. A count appears in five distinct shapes and
      // every one is covered here; the earlier version highlighted only the
      // `N tok` form and the LABELS, which left the grand total — the single
      // number saying what the run cost — rendering at plain body weight.
      //
      // The amber means "this is money". Cache hits stay green (a saving, not a
      // cost) and plain counters stay black-bold, so the hue keeps its meaning.

      // 1. `12,306 tok` in the per-call log. `?` is excluded by \d — an omitted
      //    usage must never read as a figure, let alone a free call.
      out = out.replace(
        /\b(\d[\d,]*) tok\b/g,
        (_m, n: string) => `<b style="color:${C.spend}">${n}</b> tok`,
      );

      // 2. `(in 8,268 / out 27,116)` — the split matters on its own: out ≫ in is
      //    the signature of the rule-generation blowup behind commit ec034b1d.
      out = out.replace(
        /\b(in|out) (\d[\d,]*)\b/g,
        (_m, w: string, n: string) => `${w} <b style="color:${C.spend}">${n}</b>`,
      );

      // 3. `Total tokens: 35,384` and 4. the `TOTAL  35,384` table row. The
      //    label AND its figure, so the row reads as one amber unit. Applied
      //    before the generic `Label: N` counter rule below, which would
      //    otherwise claim the number as an ordinary black-bold count.
      out = out.replace(
        /\b(Total tokens|TOTAL)\b(:?\s+)(\d[\d,]*)/g,
        (_m, label: string, gap: string, n: string) =>
          `<b style="color:${C.spend}">${label}</b>${gap}<b style="color:${C.spend}">${n}</b>`,
      );
      // 5. Per-(source × kind) rows: `category  4 calls  35,384`. The trailing
      //    total has no label of its own, so it is anchored to `N calls`.
      out = out.replace(
        /(\d+ calls?\s+)(\d[\d,]*)/g,
        (_m, calls: string, n: string) => `${calls}<b style="color:${C.spend}">${n}</b>`,
      );
      // Any remaining bare `Total tokens` / `TOTAL` label (a legacy snapshot with
      // no usage reported renders the label alone).
      out = out.replace(
        /\b(?:Total tokens|TOTAL)\b(?!<)/g,
        (m) => `<b style="color:${C.spend}">${m}</b>`,
      );

      // Cache hits — the "calls we did not pay for" figure. MUST run before the
      // `(source)` rule below, which would otherwise match this line's literal
      // "(saved)" and colour the word instead of the number.
      out = out.replace(
        /(cache hits \(saved\):\s*)(\d[\d,]*)/gi,
        (_m, label: string, n: string) => `${label}<b style="color:${C.ok}">${n}</b>`,
      );

      // `(sportshub)` on per-event lines. The exclusion list holds English words
      // that appear parenthesised in digest prose and are not source names —
      // without it "(saved)" / "(threw)" render as if they were scrapers.
      out = out.replace(/\(([a-z][a-z0-9-]{2,})\)/g, (m, s: string) =>
        /^(saved|threw|timeout|free|s|es)$/.test(s)
          ? m
          : `<span style="color:${C.source}">(${s})</span>`,
      );

      return out;
    })
    .join("\n");
}

// ── Tables ────────────────────────────────────────────────────────────────

/**
 * One column of an HTML digest table.
 *
 * `align: "right"` is for figures only — magnitudes are compared by reading down
 * a column, and a ragged right edge defeats that. `nowrap` protects short atomic
 * values (a source name, a timestamp) from being broken mid-token when a long
 * title squeezes the row.
 */
interface Col<T> {
  head: string;
  align?: "right";
  nowrap?: boolean;
  /** Pre-built HTML for the cell. MUST already be escaped by the caller. */
  cell: (row: T) => string;
}

/**
 * Render one bordered + zebra table.
 *
 * Table markup rather than divs because Outlook's Word rendering engine ignores
 * flexbox and grid, and inline styles on every cell because Gmail strips
 * <style> blocks in several contexts — the same two constraints that shaped the
 * tile row.
 *
 * Cell content arrives ALREADY ESCAPED from the caller. This function adds only
 * structure, so a scraped event title cannot introduce markup through a cell —
 * the same escape-then-decorate order `highlightBody` documents, and a test
 * feeds an <img onerror> title through a cell to pin it.
 *
 * Returns "" for an empty row set: a table with nothing but a header row is
 * chrome without information, and the digest already omits empty sections.
 */
function renderTable<T>(title: string, cols: Col<T>[], rows: T[]): string {
  if (rows.length === 0) return "";

  const th = cols
    .map(
      (c) =>
        // `scope="col"` so a screen reader can associate each cell with its
        // header — without it "sportshub" is announced with no hint that it is
        // the Source. Found by the Web Interface Guidelines review.
        `<th scope="col" style="font:600 11px/1.4 -apple-system,Segoe UI,sans-serif;` +
        `color:#57606a;text-transform:uppercase;letter-spacing:.4px;` +
        `text-align:${c.align ?? "left"};padding:7px 10px;` +
        `border-bottom:2px solid #d1d9e0;white-space:nowrap">${esc(c.head)}</th>`,
    )
    .join("");

  const tr = rows
    .map((row, i) => {
      const bg = i % 2 === 1 ? "#f6f8fa" : "#ffffff";
      const td = cols
        .map(
          (c) =>
            `<td style="font:12px/1.5 ${MONO};font-variant-numeric:tabular-nums;` +
            `color:#1f2328;text-align:${c.align ?? "left"};padding:6px 10px;` +
            `border-bottom:1px solid #eaeef2;vertical-align:top` +
            `${c.nowrap ? ";white-space:nowrap" : ";word-break:break-word"}">${c.cell(row)}</td>`,
        )
        .join("");
      return `<tr style="background:${bg}">${td}</tr>`;
    })
    .join("");

  return (
    // <h3>: a table title is subordinate to the <h2> section card that holds it,
    // completing the h1 → h2 → h3 hierarchy the guidelines ask for. First-child
    // top margin is handled by the card's own padding.
    `<h3 style="font:600 13px/1.4 -apple-system,Segoe UI,sans-serif;color:#57606a;` +
    `text-transform:uppercase;letter-spacing:.5px;margin:20px 0 7px">${esc(title)}</h3>` +
    // NO role="presentation" here. This is a DATA table, and that role tells a
    // screen reader to ignore the table semantics — which silenced all 41 <th>
    // headers and left a blind operator an unlabelled stream of numbers. The role
    // belongs only on the tile LAYOUT table. `<caption>` carries the accessible
    // name (visually hidden, since the styled title div above already shows it).
    `<table cellpadding="0" cellspacing="0" ` +
    `style="width:100%;border-collapse:collapse;border:1px solid #d1d9e0;` +
    `border-radius:4px;margin:0 0 4px">` +
    `<caption style="position:absolute;width:1px;height:1px;overflow:hidden;` +
    `clip:rect(0 0 0 0);white-space:nowrap">${esc(title)}</caption>` +
    `<thead><tr style="background:#f6f8fa">${th}</tr></thead><tbody>${tr}</tbody></table>`
  );
}

/** The two columns most tables share. */
const SOURCE: Col<{ source: string }> = {
  head: "Source",
  nowrap: true,
  cell: (r) => `<span style="color:${C.source}">${esc(r.source)}</span>`,
};
const EVENT: Col<{ title: string }> = {
  head: "Event",
  cell: (r) => `<span>${esc(r.title)}</span>`,
};

/**
 * Render a timestamp for the digest, in SGT.
 *
 * Was a regex slice of the ISO digits, which is only correct when the string
 * happens to be written in SGT. It is not always: `auto-fix.ts` builds
 * `"...T00:00:00+08:00"` for a fresh answer, while the same answer replayed
 * from `deepseek_date_cache` (a `timestamptz` column) comes back as
 * `"2026-09-20T16:00:00+00:00"`. Slicing that printed SGT midnight as
 * "2026-09-20 16:00" — one day early, with a 16:00 that is not a start time at
 * all. On 2026-09-05 all six auto-resolved rows were cache hits, so all six
 * were wrong, and the raw text of each ("21 - 27 Sep 2026" against a printed
 * 2026-09-20) is what gives it away.
 *
 * Converting rather than slicing also makes the two shapes render identically,
 * so an event no longer reads differently on the day it was paid for than on
 * the days it is served from cache.
 *
 * Exported for the test that pins those live values.
 */
export function renderDigestTime(iso: string): string {
  const dt = fromISO(iso);
  // Unparseable input is shown verbatim rather than blanked — a malformed
  // timestamp is exactly the defect this column exists to reveal.
  if (!dt.isValid) return iso;
  return dt.setZone(SGT).toFormat("yyyy-MM-dd HH:mm");
}

function dateTables({ autoResolved, needsReview }: DigestReport["date"]): string {
  return (
    renderTable<AutoResolvedItem>(
      "Date / Time — auto-resolved",
      [
        EVENT,
        SOURCE,
        {
          head: "Resolved to",
          nowrap: true,
          cell: (e) => `<b style="color:${C.date}">${esc(renderDigestTime(e.time))}</b>`,
        },
        {
          head: "Rule",
          nowrap: true,
          cell: (e) =>
            e.ruleSaved
              ? `<b style="color:${C.ok}">saved</b>`
              : `<span style="color:${C.muted}">one-off</span>`,
        },
      ],
      autoResolved,
    ) +
    renderTable<NeedsReviewItem>(
      "Date / Time — needs manual review",
      [
        EVENT,
        SOURCE,
        {
          head: "Confidence",
          align: "right",
          cell: (e) => `<b style="color:${C.alert}">${e.confidence}</b>`,
        },
        { head: "Raw text", cell: (e) => `<span>${esc(e.rawText.slice(0, 60))}</span>` },
      ],
      needsReview,
    )
  );
}

function categoryTable(fixed: CategoryFixItem[]): string {
  return renderTable<CategoryFixItem>(
    "Category — reclassified",
    [
      EVENT,
      SOURCE,
      {
        head: "From",
        nowrap: true,
        cell: (e) => `<span style="color:${C.muted}">${esc(e.oldCategory.join(", "))}</span>`,
      },
      {
        head: "To",
        nowrap: true,
        cell: (e) => `<b style="color:${C.category}">${esc(e.newCategory.join(", "))}</b>`,
      },
    ],
    fixed,
  );
}

function deepSeekTables(d: DeepSeekReport): string {
  return (
    callsTable(d.calls) +
    tokensTable(d) +
    cacheHitsTable(d.cacheHits) +
    callCountsTable(d.callCounts) +
    learnedTable(d.learned) +
    batchesTable(d.batches)
  );
}

function callsTable(calls: DigestCall[]): string {
  return renderTable<DigestCall>(
    "DeepSeek — calls by event",
    [
      SOURCE,
      EVENT,
      { head: "Kind", nowrap: true, cell: (c) => `<span>${esc(c.kind)}</span>` },
      {
        head: "Outcome",
        nowrap: true,
        cell: (c) => `<b style="color:${c.wasted ? C.alert : C.ok}">${esc(c.outcome)}</b>`,
      },
      {
        head: "Tokens",
        align: "right",
        nowrap: true,
        cell: (c) => {
          // `?` (not 0) when the provider omitted usage — an unknown cost must
          // never read as a free call, the same rule the text log follows.
          if (!c.usage) return `<span style="color:${C.muted}">?</span>`;
          return `<b style="color:${C.spend}">${fmtNum(c.usage.total)}</b>${rerunMark(c)}`;
        },
      },
    ],
    calls,
  );
}

/** `↑` for a ceiling escalation, `×N` for a transport retry: the text log draws the same distinction. */
function rerunMark({ rerun, attempts }: DigestCall): string {
  if (!rerun) return "";
  return rerun === "escalated"
    ? ` <span style="color:${C.warn}" title="escalated to the raised ceiling">↑</span>`
    : ` ×${attempts}`;
}

type TokenRow = DeepSeekReport["tokenRows"][number];

function tokensTable({ tokenRows, tokens }: DeepSeekReport): string {
  if (tokenRows.length === 0) return "";
  // The TOTAL row is a real <tbody> row, not a <tfoot>: several clients drop
  // tfoot styling, and the grand total is the one figure that must not
  // silently lose its emphasis.
  type Total = DeepSeekTokenUsage & { source: null };
  const isTotal = (r: TokenRow | Total): r is Total => r.source === null;
  return renderTable<TokenRow | Total>(
    "DeepSeek — tokens by source",
    [
      {
        ...SOURCE,
        cell: (r) => (isTotal(r) ? `<b style="color:${C.spend}">TOTAL</b>` : SOURCE.cell(r)),
      },
      { head: "Kind", nowrap: true, cell: (r) => (isTotal(r) ? "" : esc(r.kind)) },
      { head: "Calls", align: "right", cell: (r) => (isTotal(r) ? "" : String(r.calls)) },
      {
        head: "Tokens",
        align: "right",
        nowrap: true,
        cell: (r) => `<b style="color:${C.spend}">${fmtNum(r.total)}</b>`,
      },
      {
        head: "In / out",
        align: "right",
        nowrap: true,
        cell: (r) =>
          `<span style="color:${C.muted}">${fmtNum(r.prompt)} / ${fmtNum(r.completion)}</span>`,
      },
    ],
    [...tokenRows, ...(tokens ? [{ ...tokens, source: null }] : [])],
  );
}

/**
 * Date and category caches share one table with a `Cache` column: they answer
 * the same question. Was a "·"-joined run that grew a segment per source — the
 * 2026-09-01 digest had ten on one wrapped line, which is precisely the shape a
 * column fixes.
 */
function cacheHitsTable(hits: CacheHitRow[]): string {
  return renderTable<CacheHitRow>(
    "DeepSeek — cache hits (calls avoided)",
    [
      { head: "Cache", nowrap: true, cell: (r) => esc(r.cache) },
      SOURCE,
      {
        head: "Cache hits (saved)",
        align: "right",
        cell: (r) => `<b style="color:${C.ok}">${fmtNum(r.count)}</b>`,
      },
      {
        head: "via title",
        align: "right",
        // An em dash where the cache has no such fallback, not a misleading 0.
        cell: (r) =>
          `<span style="color:${C.muted}">${r.viaTitle === null ? "—" : fmtNum(r.viaTitle)}</span>`,
      },
    ],
    hits,
  );
}

/** One table for every kind, `Kind` telling them apart: all answer "how many calls did this source cost". */
function callCountsTable(counts: CallCountRow[]): string {
  return renderTable<CallCountRow>(
    "DeepSeek — calls by source",
    [
      { head: "Kind", nowrap: true, cell: (r) => esc(r.kind) },
      SOURCE,
      {
        head: "Calls",
        align: "right",
        cell: (r) => `<b style="color:${C.spend}">${fmtNum(r.count)}</b>`,
      },
    ],
    counts,
  );
}

function learnedTable({ saved, outcomes }: DeepSeekReport["learned"]): string {
  return renderTable<LearnOutcome>(
    `DeepSeek — rule learning (${saved} of ${outcomes.length} saved)`,
    [
      SOURCE,
      { head: "Event", cell: (o) => esc(o.title) },
      {
        head: "Verdict",
        nowrap: true,
        cell: (o) =>
          o.saved
            ? `<b style="color:${C.ok}">saved</b>`
            : `<span style="color:${C.alert}">${esc(o.reason ?? "rejected")}</span>`,
      },
      {
        head: "Pattern",
        nowrap: true,
        cell: (o) =>
          o.saved
            ? `<span style="color:${C.date}">${esc(o.pattern_name ?? "?")}</span>`
            : `<span style="color:${C.muted}">—</span>`,
      },
    ],
    outcomes,
  );
}

function batchesTable(batches: DeepSeekReport["batches"]): string {
  const rows = batches.flatMap(({ call, events }, i) =>
    events.map((e) => ({ ...e, batch: `${i + 1} (${call.outcome})` })),
  );
  return renderTable<(typeof rows)[number]>(
    "DeepSeek — events in category batches",
    [
      { head: "Batch", nowrap: true, cell: (r) => esc(r.batch) },
      SOURCE,
      { head: "Event", cell: (r) => esc(r.title) },
      {
        head: "Source id",
        nowrap: true,
        cell: (r) => `<span style="color:${C.muted}">${esc(r.sourceId)}</span>`,
      },
    ],
    rows,
  );
}
