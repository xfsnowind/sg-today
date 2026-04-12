import { createClient } from "@supabase/supabase-js";
import { getEvents } from "@sg-today/supabase-client";
import type { Metadata } from "next";
import type { Event } from "@sg-today/types";
import HomeClient from "@/app/home-client";
import { EventListJsonLd } from "@/components/json-ld";

export const metadata: Metadata = {
  title: "Free Events in Singapore Today",
  description:
    "Discover free events happening in Singapore today and this week — community activities, museum visits, outdoor markets, performances and more. Always free.",
  openGraph: {
    title: "Free Events in Singapore Today",
    description:
      "Discover free events happening in Singapore today and this week — community activities, museum visits, outdoor markets, performances and more.",
  },
};

export default async function FreePage() {
  let initialEvents: Event[] = [];
  let initialCount = 0;

  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    );
    const { data, count } = await getEvents(supabase, {
      date: "today",
      category: "free",
      limit: 200,
    });
    initialEvents = data;
    initialCount = count;
  } catch {
    // Client will fetch on mount if server-side prefetch fails
  }

  return (
    <>
      <EventListJsonLd events={initialEvents} pageTitle="Free Events in Singapore Today" />
      <HomeClient
        initialEvents={initialEvents}
        initialCount={initialCount}
        initialDate="today"
        initialCategory="free"
      />
    </>
  );
}
