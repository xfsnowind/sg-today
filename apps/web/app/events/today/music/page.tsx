import { createClient } from "@supabase/supabase-js";
import { getEvents } from "@sg-today/supabase-client";
import type { Metadata } from "next";
import type { Event } from "@sg-today/types";
import HomeClient from "@/app/home-client";
import { EventListJsonLd } from "@/components/json-ld";

export const metadata: Metadata = {
  title: "Concerts & Music Events in Singapore Today",
  description:
    "Find live music and concerts happening in Singapore today — indie gigs, jazz, classical, electronic, pop and more. All genres, all venues.",
  openGraph: {
    title: "Concerts & Music Events in Singapore Today",
    description:
      "Find live music and concerts happening in Singapore today — indie gigs, jazz, classical, electronic, pop and more.",
  },
};

export default async function MusicPage() {
  let initialEvents: Event[] = [];
  let initialCount = 0;

  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    );
    const { data, count } = await getEvents(supabase, {
      date: "today",
      category: "music",
      limit: 200,
    });
    initialEvents = data;
    initialCount = count;
  } catch {
    // Client will fetch on mount if server-side prefetch fails
  }

  return (
    <>
      <EventListJsonLd
        events={initialEvents}
        pageTitle="Concerts & Music Events in Singapore Today"
      />
      <HomeClient
        initialEvents={initialEvents}
        initialCount={initialCount}
        initialDate="today"
        initialCategory="music"
      />
    </>
  );
}
