/**
 * thekallang (Sports Hub) detail-page readers for ticket-release extraction
 * (#61).
 *
 * `sportshub-detail.ts` hands us the HTML that was fetched for the dates and
 * the price anyway, so this adds ZERO upstream requests.
 */
import { recordStructureWarning } from "../health/structure-warnings.js";

/**
 * HTML → text with `textContent` semantics.
 *
 * 🚨 Deliberately visibility-BLIND. The ticket-release ladder sits inside the
 * `Booking & Pricing` tab panel, which carries `hidden`. Measured on the BTS
 * page: static HTML has 8 × `Start:`, rendered `body.innerText` has 0,
 * rendered `body.textContent` has 4. Anything that skips hidden nodes returns
 * no release times at all — and returns them as a plausible-looking "this
 * event has no ticketing block", which is why BTS was once written off as
 * having no ladder. If a future refactor adds `hidden` awareness here, every
 * release time disappears and nothing goes red.
 *
 * ⚠️ NOT `html-utils.ts`'s `stripHtmlTags`, and not one of its four local
 * copies. The shared version strips tags but leaves `<script>` / `<style>`
 * CONTENT in the output and decodes no entities. Measured across all 8
 * captured fixtures the script bodies carry zero on-sale keywords, so the
 * predicted "analytics nonce churns the hash" failure does not reproduce
 * today — but a page's worth of minified JS in the text is wrong regardless,
 * and one GA event label named "On Sale" would make it real. Cheap structural
 * defence, so we take it.
 */
export function detailToText(html: string): string {
  if (!html) return "";
  return (
    html
      .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
      .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      // `&amp;` last, so `&amp;lt;` does not decode twice into a tag.
      .replace(/&amp;/gi, "&")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/**
 * Remove promo carousels — other events' cards injected into this page's DOM
 * (#61).
 *
 * For the page of an event use `kallangOwnPart`: it also says when there was no carousel.
 *
 * 🚨 THE HIGHEST-RISK DEFECT IN THIS FEATURE, because it writes wrong data
 * rather than leaving a field empty. Measured on all 8 captured fixtures:
 * LANY's release prose appears on 8 of 8, including a Pokémon fun run, a
 * pickleball series and the Anirudh tour — none of which have a ticket ladder
 * at all. A naive extractor stamps LANY's release times onto every one of
 * them, and every test plus the digest stays green because the field HAS a
 * value. And the on-sale keyword set matches `Presale` / `On Sale`, while the
 * bleed is prose-form ("Mastercard Presale starts 25 March…") with no
 * `Start:` label — so the signature WOULD absorb it. This cut is a
 * precondition for the signature being correct at all, not optional hardening.
 *
 * WHY HTML-LEVEL AND NOT TEXT-LEVEL. The predecessor design cut on text
 * markers (`You may also like`, `Related Events`, …); those match ZERO live
 * pages, so it was an identity function whose tests passed against the same
 * non-existent markers. The bleed prose is preceded directly by each page's
 * own copy with no stable delimiter — only the container hierarchy separates
 * them:
 *
 *   div.cardcarousel                <- exactly 1 per page, wraps all cards
 *     div.cmp-carousel
 *       div.swiper-slide  xN
 *         div.cardcontentfragment   <- another event's content fragment
 *
 * Verified by execution over all 8 fixtures: 10 360 bytes removed from each,
 * bleed gone from 8/8, own-tier `Start:` counts unchanged (BTS 8→8, The Weeknd
 * 10→10, Bruno Mars 4→4, Jay Chou 4→4, BIGBANG 8→8, and 0→0 on the three
 * genuinely ticket-less pages). Not one real tier lost.
 *
 * Depth-counted rather than a regex to the closing tag: these are nested
 * divs, and a non-greedy `[\s\S]*?</div>` would stop at the first inner close
 * and leave most of the carousel behind.
 *
 * ⚠️ Must run BEFORE `detailToText` — HTML layer, then text layer. Reversed,
 * it is completely inert. And do NOT "fix" a future bleed by deleting the word
 * LANY: that treats the symptom, and the next promoted event breaks it again.
 */
export function dropPromoCarousels(html: string): string {
  if (!html) return "";
  const out: string[] = [];
  let pos = 0;
  const opener = /<div[^>]*class="[^"]*\bcardcarousel\b[^"]*"/g;
  let m: RegExpExecArray | null;
  while ((m = opener.exec(html)) !== null) {
    const start = m.index;
    if (start < pos) continue;
    let depth = 0;
    let endIdx = html.length;
    const tag = /<div\b|<\/div>/g;
    tag.lastIndex = start;
    let t: RegExpExecArray | null;
    while ((t = tag.exec(html)) !== null) {
      if (t[0] === "</div>") {
        depth -= 1;
        if (depth === 0) {
          endIdx = t.index + t[0].length;
          break;
        }
      } else {
        depth += 1;
      }
    }
    out.push(html.slice(pos, start));
    pos = endIdx;
    opener.lastIndex = pos;
  }
  out.push(html.slice(pos));
  return out.join("");
}

/** What an event page says about its own event. Every reader of the page takes one of these. */
export interface OwnPart {
  /** For what a card of another event never has: a table, a Dates panel, an "Event Time" card. */
  html: string;
  /** For what its text can say too, a price for one. Empty when the cards were not found. */
  prose: string;
}

/**
 * The page without the cards of other events. Until #836 only the release text was read
 * that way. On 2026-12-25 one of the three cards was ENHYPEN's ("priced from $168 to $388",
 * "at 7pm"), and all 23 listed events were stored at S$168 to S$388.
 *
 * All 58 pages recorded since the rebuild have the block of cards. On a page without it the
 * markup has changed or the page is a shell, and the cards can stand anywhere. No sentence
 * is trusted then, and the digest asks for action. Without a price table the event keeps its
 * stored price, and it keeps its stored release. An hour that stands only in a sentence is
 * lost, as `start_time` is written every run; none of the recorded pages has it only there.
 */
export function kallangOwnPart(page: string, url?: string): OwnPart {
  const html = dropPromoCarousels(page);
  if (html !== page) return { html, prose: html };
  recordStructureWarning({
    source: "sportshub",
    selector: "div.cardcarousel",
    detail:
      "the block with cards of other events was not found on an event page, so its sentences " +
      "are not read: the event keeps the price and the ticket release that are stored, unless " +
      "the page has a price table",
    url,
  });
  return { html, prose: "" };
}

/**
 * Release wording we care about. Deliberately broad: the tier LABELS upstream
 * are wildly divergent — `Artist Presale`, `VISA Presale`, `Trip.com Presale`,
 * `UOB Visa Cards Presale`, `KrisFlyer Priority Sale`, `OCBC Cardmembers
 * Priority Sale`, `ARMY Membership Presale`, `BIGBANG V.I.P MEMBERSHIP
 * PRESALE`, `Klook Sale` — so we match the release VERBS and the `Start:` /
 * `End:` labels rather than trying to enumerate sponsors.
 */
const ONSALE_KEYWORDS =
  /(Start:|End:|Presale|Pre-sale|General Sale|Public Sale|General On-?sale|Ballot|Priority Sale|On Sale)/i;

/**
 * Second line of defence only — the churn sources are already excluded by the
 * keyword filter above, since none of them mention a release.
 */
const NOISE = /Give Feedback|opens in a new tab|OK,\s*Thanks|Privacy & Cookie/gi;

/**
 * A fragment only earns its place if it actually states WHEN something opens.
 *
 * 🚨 THE COST GUARD, and it is load-bearing rather than tidy-up. Upstream
 * repeats every tier's NAME in places that carry no time at all — the price
 * table (`CAT 1 S$328`), the per-transaction caps (`4 tickets per account per
 * event day for General Onsale`), the `Ticket Purchase Limit` block. Those
 * match the keyword set above while offering nothing to extract.
 *
 * Measured on the BTS page, same four tiers either way:
 *   full signature (1 217 chars)  -> reasoning 4 146 tokens
 *   time-bearing only (633 chars) -> reasoning   931 tokens
 * A 4.5x bill — and at the output cap the reasoning consumed the whole budget,
 * so the visible answer truncated mid-object and EVERY ticketed page reported
 * zero tiers while being billed in full. Raising the cap does not fix that;
 * reasoning expands to fill whatever it is given.
 *
 * Matched on a date or a clock time, NOT on the `Start:` label: Bruno Mars and
 * the Anirudh tour state their whole ladder in prose ("general onsale happens
 * on Monday, September 14 at 10am") with no label anywhere, and a
 * label-based trim would delete those events entirely.
 */
const HAS_RELEASE_TIME =
  /\d{1,2}[:.]\d{2}\s*(?:am|pm)?|\d{1,2}\s*(?:am|pm)\b|\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i;

/**
 * Where the release ladder ends and the purchase rules begin.
 *
 * TRUNCATED here, deliberately, rather than used to discard the fragment. A
 * first attempt dropped any fragment matching these words and silently lost a
 * real tier on two pages: BTS's `Start: 5 Jun 2026 : 12PM ... Klook Sale` and
 * BIGBANG's `Start: 3 September 2026, 4PM ...` both TRAIL INTO the price
 * table, so discarding the fragment discarded its release time with it. The
 * consistency guard caught it — 4 markers became 3.
 */
const PURCHASE_RULE_TAIL = /\s*(?:Ticket Prices|Ticket Purchase Limit|NOTE:\s*Limited to)[\s\S]*$/i;

/**
 * Drop AEM's escaped-JSON attributes — `data-cmp-data-layer` duplicates the
 * page's whole ticket ladder verbatim, and `data-props` carries escaped
 * markup residue (#61).
 *
 * 🚨 MEASURED, and it changes the arithmetic every guard in this file depends
 * on. Every tier appears TWICE on these pages: once inside the attribute as
 * escaped markup (`&lt;b>Start:&lt;/b> 3 Jun 2026`) and once as the rendered
 * text. Raw `Start:` counts are therefore exactly doubled — BTS 8 for 4 real
 * tiers, The Weeknd 10 for 5, BIGBANG 8 for 4.
 *
 * Verified across all 8 fixtures: stripping the attribute halves the count
 * precisely (8→4, 10→5, 4→2, 0→0) and ZERO release dates exist only inside
 * the blob — the rendered text is complete on its own.
 *
 * Cut at the HTML layer while the attribute boundary still exists. Undoing it
 * afterwards in text does not work: `detailToText` decodes `&amp;nbsp;` one
 * level into a literal `&nbsp;`, so the two copies of a tier differ by that
 * residue and no string comparison collapses them. A first attempt deduped
 * fragments by "label + instant" instead and silently merged BTS's General
 * Sale with its Klook Sale — both open `5 Jun 2026 : 12PM` — losing a real
 * tier. Dropping the duplicate at the source has no such ambiguity.
 *
 * Its sibling `id="text-<hash>"` attributes are content-derived and identical
 * across two fetches, so neither was ever a hash-churn source.
 */
export function dropEscapedDataLayer(html: string): string {
  if (!html) return "";
  // `data-props` is stripped alongside it: measured on all 8 fixtures it
  // carries ZERO release markers (tier counts identical with and without it)
  // but it does hold escaped markup whose `\r\n` residue would otherwise
  // survive into the signature as noise.
  return html.replace(/\sdata-(?:props|cmp-data-layer)="[^"]*"/g, " ");
}

/**
 * The hash input for on-sale extraction caching (#61).
 *
 * 🚨 NOT the whole description, and NOT a sliced-out ticketing block. Both
 * were measured and rejected:
 *
 *   - whole description → 15% two-run churn (5/34 pages) from the lazily
 *     rendered `Give Feedback` widget: ~10 000 characters differing by 14,
 *     similarity 0.999, a completely different hash, ≈22 wasted DeepSeek
 *     calls per day.
 *   - sliced block → 6/34 pages sliced to "" and all sharing sha256(""), BTS
 *     among them while genuinely carrying tiers. Empty signature → constant
 *     hash → permanent cache hit → that event's release info is NEVER read
 *     again, presenting as a healthy cache-hit rate. Hashing the extraction
 *     RESULT lets a bug in the extractor masquerade as "content unchanged".
 *
 * So: extract on-sale-bearing fragments from the FULL body with no
 * block-boundary detection at all. `Give Feedback` carries no release keyword
 * and is excluded by construction; NOISE is only a second line of defence.
 *
 * Fragments are joined with " | " so a tier added or removed changes the
 * string, while unrelated marketing edits do not.
 */
export function onsaleSignature(body: string): string {
  if (!body) return "";
  const cleaned = body.replace(NOISE, " ");
  // Split so each `Start:` / `End:` opens its own fragment, then keep only
  // the fragments that carry release wording.
  const parts = cleaned.split(/(?<=[.!?])\s+|(?=\bStart:)|(?=\bEnd:)/);
  const out: string[] = [];
  for (const raw of parts) {
    const p = raw.replace(/\s+/g, " ").trim();
    if (!p || !ONSALE_KEYWORDS.test(p)) continue;
    // Keyword alone is not enough — see HAS_RELEASE_TIME for the 4.5x
    // reasoning-token cost of keeping timeless tier mentions.
    // Cut the price/purchase-rule tail off the END of a fragment rather than
    // rejecting the fragment: the last real tier on several pages runs
    // straight into it.
    const trimmed = p.replace(PURCHASE_RULE_TAIL, "").trim();
    if (!trimmed || !ONSALE_KEYWORDS.test(trimmed)) continue;
    // Keyword alone is not enough — see HAS_RELEASE_TIME for the 4.5x
    // reasoning-token cost of keeping timeless tier mentions.
    if (!HAS_RELEASE_TIME.test(trimmed)) continue;
    out.push(trimmed);
  }
  return out.join(" | ");
}

/**
 * Consistency guard (#61). A signature that drops release markers present in
 * the body is the one failure mode that hides itself: fewer markers → a stable
 * but WRONG hash → permanent cache hit → that event's release info is never
 * read again, while the digest reports a healthy cache-hit rate and the bill
 * looks great.
 *
 * 🚨 Deliberately NOT triggered by an empty signature. 3 of the 8 captured
 * pages (7 of 34 live) legitimately carry no ticketing block at all — a fun
 * run, a pickleball series. Warning on those would put "parser structure
 * changed: sportshub" in the digest SUBJECT LINE on every single run, which is
 * both permanent noise and a mask over a genuine dates-panel break, since that
 * uses the same source slot. Exactly the "day 1 and day 60 render the same
 * line" failure CLAUDE.md rule 3 exists to prevent.
 *
 * Counted against the SAME text the signature was built from, so the caller
 * must pass the body it actually signed. `dropEscapedDataLayer` runs at the
 * HTML layer before either, which is why this can be a plain count and not a
 * dedup — see that function for why deduping in text loses real tiers.
 */
export function assertSignatureConsistent(body: string, signature: string, url?: string): void {
  const inBody = (body.match(/Start:/g) ?? []).length;
  if (inBody === 0) return; // legitimately no ladder — silence is correct
  const inSig = (signature.match(/Start:/g) ?? []).length;
  if (inSig >= inBody) return; // healthy
  recordStructureWarning({
    source: "sportshub",
    selector: "onsaleSignature",
    detail: `signature dropped release markers (${inSig}/${inBody})`,
    url,
    sample: body.slice(0, 300),
  });
}
