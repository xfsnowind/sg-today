/**
 * thekallang (Sports Hub) detail-page readers for ticket-release extraction
 * (#61).
 *
 * The scraper stays a thin fetch (CLAUDE.md); every parsing decision lives
 * here. `sources/sports-hub.ts` only hands us the HTML it already fetched for
 * date/price enrichment, so this adds ZERO upstream requests.
 */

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
