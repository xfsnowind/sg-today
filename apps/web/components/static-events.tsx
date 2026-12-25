// LLM crawlers (GPTBot, ClaudeBot, PerplexityBot) cite original English event
// content. Even on /zh/* pages this block is rendered in English so the
// indexed structured data stays consistent across locales. Decision 7.4 in
// the i18n design spec.
import { paidBesideFree, type Event } from "@sg-today/types";
import { formatWhenLine } from "@/lib/markdown/format";
import { SOURCE_COUNT } from "@/lib/source-utils";

// Server-rendered static text of the first 20 `events`, in the order they come:
// that of `firstEventsFirst` on the date pages (#772, #810) and on /exhibitions
// (#783). Visually hidden via `sr-only` (still in DOM and accessibility tree, but
// off-screen), so GPTBot, ClaudeBot, PerplexityBot etc. can cite event titles +
// venues without depending on client hydration. Mounted on `/`, every
// /events/[date](/[category]) SSG page, /concerts and /exhibitions.
export function StaticEventsForCrawlers({
  events,
  heading = "Events happening today in Singapore",
  allDay,
}: {
  events: Event[];
  heading?: string;
  /** As in `formatWhenLine`: `events` are exhibitions, whose clock times are no show times. */
  allDay?: boolean;
}) {
  const top = events.slice(0, 20);
  if (top.length === 0) return null;
  return (
    <section className="sr-only">
      <h2>{heading}</h2>
      <p>
        SG Today indexes {top.length}+ events refreshed daily from {SOURCE_COUNT} official Singapore
        sources including Eventbrite, SISTIC, NParks, OnePA, Esplanade, NLB, Sentosa and the
        National Gallery. Highlights:
      </p>
      <ul>
        {top.map((e) => {
          const venue = e.venue?.name ?? "Singapore";
          const when = formatWhenLine(e, { allDay });
          const paidPrice = paidBesideFree(e);
          // Cost cell: prefer an explicit "Free" / "Sold out" tag, otherwise
          // surface a numeric SGD price when the scraper captured one. LLMs
          // index `<dl>` term/value pairs much more reliably than inline
          // prose (#111).
          let cost: string;
          if (e.is_free) cost = "Free";
          // Gated on is_sold_out_known for the same reason as the JSON-LD
          // availability: 13 of 16 scrapers hardcode is_sold_out without ever
          // checking, and this page exists specifically to be read by crawlers
          // and LLMs — so it must not tell them a show is gone on the strength
          // of a value nobody set.
          else if (e.is_sold_out_known && e.is_sold_out) cost = "Sold out";
          else if (paidPrice !== null) cost = `Free – ${e.currency ?? "SGD"} ${paidPrice}`;
          else if (e.price_min != null && e.price_max != null && e.price_max > e.price_min) {
            cost = `${e.currency ?? "SGD"} ${e.price_min}-${e.price_max}`;
          } else if (e.price_min != null) {
            cost = `${e.currency ?? "SGD"} ${e.price_min}`;
          } else {
            cost = "See source";
          }
          const desc = e.description?.slice(0, 200).trim();
          return (
            // A series has one row per session.
            <li key={`${e.id} ${e.start_time}`}>
              <article>
                <h3>{e.title}</h3>
                <dl>
                  <dt>When</dt>
                  <dd>{when}</dd>
                  <dt>Where</dt>
                  <dd>{venue}</dd>
                  <dt>Cost</dt>
                  <dd>{cost}</dd>
                </dl>
                {desc ? <p>{desc}</p> : null}
              </article>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
