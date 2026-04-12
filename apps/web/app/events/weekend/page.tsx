import { createClient } from "@supabase/supabase-js";
import { getEvents } from "@sg-today/supabase-client";
import type { Metadata } from "next";
import type { Event } from "@sg-today/types";
import HomeClient from "@/app/home-client";
import { EventListJsonLd } from "@/components/json-ld";

export const metadata: Metadata = {
  title: "Singapore Events This Weekend",
  description:
    "Discover the best events happening this weekend in Singapore — concerts, exhibitions, markets, outdoor activities and more. Updated weekly.",
  openGraph: {
    title: "Singapore Events This Weekend",
    description:
      "Discover the best events happening this weekend in Singapore — concerts, exhibitions, markets, outdoor activities and more.",
  },
};

export default async function WeekendPage() {
  let initialEvents: Event[] = [];
  let initialCount = 0;

  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    );
    const { data, count } = await getEvents(supabase, { date: "weekend", limit: 200 });
    initialEvents = data;
    initialCount = count;
  } catch {
    // Client will fetch on mount if server-side prefetch fails
  }

  return (
    <>
      <EventListJsonLd events={initialEvents} pageTitle="Singapore Events This Weekend" />
      <HomeClient
        initialEvents={initialEvents}
        initialCount={initialCount}
        initialDate="weekend"
      />
    </>
  );
}
