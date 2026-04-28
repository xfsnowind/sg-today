import { getEvents } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import type { Metadata } from "next";
import type { Event } from "@sg-today/types";
import HomeClient from "./home-client";
import { WebsiteJsonLd, EventListJsonLd } from "@/components/json-ld";

export const metadata: Metadata = {
  title: "Things to Do in Singapore Today",
  description:
    "Find events happening in Singapore today — free activities, concerts, family fun, exhibitions and more. Updated daily from 20+ sources.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "Things to Do in Singapore Today",
    description:
      "Find events happening in Singapore today — free activities, concerts, family fun, exhibitions and more.",
  },
};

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
// `sr-only` and aria-hidden from screen readers (the interactive cards below
// carry the same info), but indexable by crawlers that don't run JS — so
// GPTBot, ClaudeBot, PerplexityBot etc. can cite event titles + venues
// without depending on client hydration.
function StaticEventsForCrawlers({ events }: { events: Event[] }) {
  const top = events.slice(0, 20);
  if (top.length === 0) return null;
  return (
    <section aria-hidden="true" className="sr-only">
      <h2>Events happening today in Singapore</h2>
      <p>
        SG Today indexes {top.length}+ events refreshed every six hours from 20+ official Singapore
        sources including Eventbrite, SISTIC, NParks, OnePA, Esplanade, NLB, Sentosa and the
        National Gallery. Highlights:
      </p>
      <ul>
        {top.map((e) => {
          const venue = e.venue?.name ?? "Singapore";
          const when = formatSgtDateTime(e.start_time);
          const tags: string[] = [];
          if (e.is_free) tags.push("Free");
          if (e.is_sold_out) tags.push("Sold out");
          const tagSuffix = tags.length > 0 ? ` (${tags.join(", ")})` : "";
          const desc = e.description?.slice(0, 200).trim();
          return (
            <li key={e.id}>
              <article>
                <h3>{e.title}</h3>
                <p>
                  {venue} · {when}
                  {tagSuffix}
                  {desc ? ` — ${desc}` : ""}
                </p>
              </article>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default async function Home() {
  let initialEvents: Event[] = [];
  let initialCount = 0;

  try {
    const supabase = getServerSupabase();
    const { data, count } = await getEvents(supabase, { date: "today", limit: 200 });
    initialEvents = data;
    initialCount = count;
  } catch {
    // Client will fetch on mount if server-side prefetch fails
  }

  return (
    <>
      <WebsiteJsonLd />
      <EventListJsonLd events={initialEvents} pageTitle="Things to Do in Singapore Today" />
      <StaticEventsForCrawlers events={initialEvents} />
      <HomeClient initialEvents={initialEvents} initialCount={initialCount} />
    </>
  );
}
