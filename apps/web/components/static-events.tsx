// LLM crawlers (GPTBot, ClaudeBot, PerplexityBot) cite original English event
// content. Even on /zh/* pages this block is rendered in English so the
// indexed structured data stays consistent across locales. Decision 7.4 in
// the i18n design spec.
import type { Event } from "@sg-today/types";

function formatSgtDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-SG", {
    timeZone: "Asia/Singapore",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

// Server-rendered static text of the first ~20 events. Visually hidden via
// `sr-only` (still in DOM and accessibility tree, but off-screen), so GPTBot,
// ClaudeBot, PerplexityBot etc. can cite event titles + venues without
// depending on client hydration. Mounted on `/` and every
// /events/[date](/[category]) SSG page.
export function StaticEventsForCrawlers({
  events,
  heading = "Events happening today in Singapore",
}: {
  events: Event[];
  heading?: string;
}) {
  const top = events.slice(0, 20);
  if (top.length === 0) return null;
  return (
    <section className="sr-only">
      <h2>{heading}</h2>
      <p>
        SG Today indexes {top.length}+ events refreshed daily from 20+ official Singapore sources
        including Eventbrite, SISTIC, NParks, OnePA, Esplanade, NLB, Sentosa and the National
        Gallery. Highlights:
      </p>
      <ul>
        {top.map((e) => {
          const venue = e.venue?.name ?? "Singapore";
          const when = formatSgtDateTime(e.start_time);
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
          else if (e.price_min != null && e.price_max != null && e.price_max > e.price_min) {
            cost = `${e.currency ?? "SGD"} ${e.price_min}-${e.price_max}`;
          } else if (e.price_min != null) {
            cost = `${e.currency ?? "SGD"} ${e.price_min}`;
          } else {
            cost = "See source";
          }
          const desc = e.description?.slice(0, 200).trim();
          return (
            <li key={e.id}>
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
